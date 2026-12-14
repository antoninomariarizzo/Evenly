// All shipped icons are generated from the versioned vector mark.
import sharp from "sharp";
for (const [path, size] of [
  ["assets/icon.png", 1024],
  ["assets/favicon.png", 48],
  ["public/apple-touch-icon.png", 180],
  ["public/icon-192.png", 192],
  ["public/icon-512.png", 512],
  ["public/icon-192-blue.png", 192],
  ["public/icon-512-blue.png", 512],
]) {
  await sharp("assets/icon.svg").resize(size, size).png().toFile(path);
}
const mark = `<circle cx="512" cy="512" r="302" fill="none" stroke="white" stroke-width="100"/><rect x="346" y="410" width="332" height="65" rx="25" fill="white"/><rect x="346" y="549" width="332" height="65" rx="25" fill="white"/>`;
const foreground = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><g transform="translate(512 512) scale(.7) translate(-512 -512)">${mark}</g></svg>`;
for (const name of ["foreground", "monochrome"])
  await sharp(Buffer.from(foreground))
    .png()
    .toFile(`assets/android-icon-${name}.png`);
await sharp({
  create: { width: 1024, height: 1024, channels: 4, background: "#1859B7" },
})
  .png()
  .toFile("assets/android-icon-background.png");
