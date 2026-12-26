// The list of recipes. A new effect is one file here and one line in this list; it is data, frozen all the way down.
import circle from './circle.js';
import freeze from './freeze.js';
import wallpage from './wallpage.js';
import wallword from './wallword.js';
import push from './push.js';
import roll from './roll.js';
import snap from './snap.js';
import stamp from './stamp.js';
import tag from './tag.js';
import tilt from './tilt.js';
import tear from './tear.js';
import marker from './marker.js';
import page from './page.js';
import whip from './whip.js';
import zoom from './zoom.js';

const frozen = (value) => {
  if (value && typeof value === 'object') Object.values(value).forEach(frozen);
  return Object.freeze(value);
};

export const RECIPES = frozen({ zoom, push, snap, whip, tear, roll, page, marker, circle, stamp, tag, tilt, wallword, wallpage, freeze });
