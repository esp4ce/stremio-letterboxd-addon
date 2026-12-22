import sharp from 'sharp';

/** The faces the poster badges are written in (poster.service.ts): those the backend's image has. */
const FONT = 'DejaVu Sans, Arial, Helvetica, sans-serif';

/**
 * The poster of the one item a config no longer served gets in its catalogs. A client shows a
 * catalog as posters, with a name it cuts short under each: the message is on the poster itself,
 * in the shape posters have. Sizes leave room for the widest of the faces above.
 */
const REINSTALL_POSTER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900" font-family="${FONT}" text-anchor="middle">
  <rect width="600" height="900" fill="#0a0a0a"/>
  <rect x="15" y="15" width="570" height="870" rx="30" fill="none" stroke="#f59e0b" stroke-width="6"/>
  <circle cx="244" cy="130" r="20" fill="#ffffff"/>
  <circle cx="300" cy="130" r="20" fill="#e4e4e7"/>
  <circle cx="356" cy="130" r="20" fill="#a1a1aa"/>
  <rect x="70" y="214" width="460" height="64" rx="32" fill="#f59e0b"/>
  <text x="300" y="254" font-size="21" font-weight="bold" fill="#0a0a0a">THIS LINK NO LONGER WORKS</text>
  <text x="300" y="436" font-size="72" font-weight="bold" fill="#ffffff">REINSTALL</text>
  <text x="300" y="520" font-size="46" fill="#a1a1aa">from</text>
  <text x="300" y="616" font-size="52" font-weight="bold" fill="#ffffff">stremboxd.com</text>
  <rect x="70" y="650" width="460" height="6" rx="3" fill="#f59e0b"/>
  <text x="300" y="762" font-size="24" fill="#a1a1aa">Open the site, set up your catalogs</text>
  <text x="300" y="800" font-size="24" fill="#a1a1aa">and install Stremboxd again.</text>
</svg>`;

let poster: Promise<Buffer> | undefined;

/** Drawn once: it is the same for everyone. A failed drawing is tried again at the next request. */
export function getReinstallPoster(): Promise<Buffer> {
  poster ??= sharp(Buffer.from(REINSTALL_POSTER_SVG))
    .resize(600, 900)
    .png()
    .toBuffer()
    .catch((error: unknown) => {
      poster = undefined;
      throw error;
    });
  return poster;
}
