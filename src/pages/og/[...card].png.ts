/**
 * The embed cards (src/lib/og.ts), one PNG per page that has one, drawn at
 * build time: /og/modworks.png, /og/app/tools/crosshair-maker.png and so on.
 */
import type { APIRoute, GetStaticPaths } from "astro";
import sharp from "sharp";
import { cards, cardSvg, type Card } from "@/lib/og";

export const getStaticPaths = (() =>
  Object.entries(cards).map(([key, card]) => ({ params: { card: key }, props: { card } }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const png = await sharp(Buffer.from(cardSvg((props as { card: Card }).card)))
    .png({ compressionLevel: 9 })
    .toBuffer();
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } });
};
