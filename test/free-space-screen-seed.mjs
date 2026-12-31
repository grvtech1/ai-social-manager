// Test helper (not a test): a made-up answer of GET /api/films, two videos that may be deleted and one that may not yet.
export const FILMS_NOW = Date.parse('2027-01-01T12:00:00.000Z');

export const filmsAnswer = () => ({
  rows: [
    {
      id: 'cnt_new', title: 'Made-up reel B', lang: '', coverUrl: '/files/media/renders/b/cover.jpg', postedAt: '2026-12-20T10:00:00.000Z',
      links: [{ platform: 'youtube', url: 'https://youtu.be/bbb' }], files: 1, bytes: 900_000_000, copies: 0, copyBytes: 0,
    },
    {
      id: 'cnt_old', title: 'Made-up reel A', lang: '', coverUrl: '/files/media/renders/a/cover.jpg', postedAt: '2026-11-12T10:00:00.000Z',
      links: [{ platform: 'youtube', url: 'https://youtu.be/aaa' }, { platform: 'instagram', url: 'https://example.test/i' }, { platform: 'facebook', url: 'https://example.test/f' }],
      files: 2, bytes: 500_000_000, copies: 1, copyBytes: 200_000_000,
    },
  ],
  later: { count: 1, bytes: 100_000_000 },
});
