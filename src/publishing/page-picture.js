// Instagram takes a cover (cover_url) and carousel pictures (image_url) only from a public address. His own Facebook Page
// can give one without the Cloudflare link: the picture goes there as an unpublished photo (nobody sees it on the Page), its
// address is read back, and the photo is deleted once Instagram has it. Needs only the permission to post on the Page.
import { FACEBOOK_PUBLISH_SCOPE, facebookDeletePhoto, facebookPhotoImage, facebookPutPhoto, facebookToken } from './facebook.js';
import { isFacebookOn } from './facebook-switch.js';
import { getAccount } from './oauth.js';
import { imageInfo } from '../imageposts/image-info.js';
import { nowIso, parseJson } from '../core/util.js';

// One settings row: the photos this app put on a Page and has not seen deleted, [{ id, page }]. A crash or a stopped job leaves
// them there; the next run deletes them. Only an id Facebook gave for a photo made here is ever written in it.
const PHOTOS_KEY = 'page_photos_to_delete';
const LEFTOVERS_PER_RUN = 10;
const inUse = new Set();                                  // photos a publish running now still needs

const storedPhotos = (db) => {
  const photos = parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', PHOTOS_KEY)?.value_json, []);
  return Array.isArray(photos) ? photos : [];
};
const storePhotos = (db, photos) => db.run(
  'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  PHOTOS_KEY, JSON.stringify(photos), nowIso(),
);

/** Deletes one photo made here and forgets it; one that is gone already is forgotten too. Never an error. */
async function removePhoto({ db, token, version, photoId, log }) {
  try {
    await facebookDeletePhoto({ token, version, photoId }).catch((err) => { if (err.details?.graphSubcode !== 33) throw err; }); // 33: no such object
    storePhotos(db, storedPhotos(db).filter((p) => p.id !== photoId));
  } catch (err) {
    log(`An unpublished photo on your Facebook Page could not be deleted (${err.message}); nobody sees it, and the next run tries again`, null, 'warn');
  } finally {
    inUse.delete(photoId);
  }
}

async function removeLeftovers({ db, token, version, pageId, log }) {
  const left = storedPhotos(db).filter((p) => p.page === pageId && !inUse.has(p.id)).slice(0, LEFTOVERS_PER_RUN);
  for (const { id } of left) await removePhoto({ db, token, version, photoId: id, log });
}

/** "Post to Facebook" off means nothing at all is sent to the Page, so these photos are not either. */
export function pagePicturesPossible(db) {
  const page = getAccount(db, 'facebook');
  return page.status === 'connected' && page.scopes.includes(FACEBOOK_PUBLISH_SCOPE) && isFacebookOn(db);
}

/** The public address of a photo just put on the Page; refused when it is not secure or the copy is smaller than the file. */
async function addressOf({ token, version, photoId, file }) {
  const copy = await facebookPhotoImage({ token, version, photoId });
  const own = imageInfo(file);
  if (!/^https:\/\//.test(copy?.source ?? '')) throw new Error('Facebook gave no address for the picture');
  if (!own || !(copy.width >= own.width && copy.height >= own.height)) throw new Error('Facebook kept the picture in a smaller size');
  return copy.source;
}

/**
 * Puts `files` on the Page as unpublished photos. Returns { urls, release }, release() deleting exactly those photos (never
 * an error), or null when any of them cannot be used: the caller then uses the temporary link. A null file (a picture
 * Instagram already has) is left out and stays null in `urls`.
 */
export async function picturesOnPage({ db, secrets, settings, files, log = () => {} }) {
  if (!pagePicturesPossible(db)) return null;
  const version = settings.publishing.facebook.graphVersion;
  const made = [];
  let token = null;
  const release = async () => {
    for (const photoId of made.splice(0)) await removePhoto({ db, token, version, photoId, log });
  };
  try {
    const page = await facebookToken({ secrets });
    token = page.page_token;
    const pageId = String(page.page_id);
    await removeLeftovers({ db, token, version, pageId, log });
    const urls = [];
    for (const file of files) {
      if (file) {
        const id = await facebookPutPhoto({ token, version, pageId, file });
        made.push(id);
        inUse.add(id);
        storePhotos(db, [...storedPhotos(db), { id, page: pageId }]);
      }
      urls.push(file ? await addressOf({ token, version, photoId: made.at(-1), file }) : null);
    }
    return { urls, release };
  } catch (err) {
    log(`The picture could not be given to Instagram through your Facebook Page (${err.message})`, null, 'warn');
    await release();
    return null;
  }
}
