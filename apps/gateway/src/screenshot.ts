import { runBuffer } from "./providers/process.ts";

/** Some builds of grim can't write JPEG (Ubuntu's): then PNG, bigger but everywhere. */
let format: "jpeg" | "png" = "jpeg";

/** A picture of an output, from `grim`. */
export const screenshot = async (
  grim: string,
  shot: { readonly output: string; readonly scale: number; readonly quality: number },
  env: Record<string, string>,
) => {
  const scale = Math.min(1, Math.max(0.1, shot.scale));
  const quality = Math.round(Math.min(95, Math.max(10, shot.quality)));
  const take = (as: typeof format) =>
    runBuffer(
      grim,
      [
        ...(as === "jpeg" ? ["-t", "jpeg", "-q", String(quality)] : ["-t", "png", "-l", "1"]),
        "-s",
        String(scale),
        "-o",
        shot.output,
        "-",
      ],
      env,
    );
  const first = format; // another one, taken meanwhile, may change it
  const taken = await take(first);
  if (first === "png" || taken.code === 0 || !/jpeg support disabled/i.test(taken.stderr))
    return { ...taken, mime: `image/${first}` };
  format = "png";
  return { ...(await take("png")), mime: "image/png" };
};
