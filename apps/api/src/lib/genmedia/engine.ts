/**
 * The contracts of the generative media engines behind AI series: one draws character sheets, the other turns a
 * shot description plus the characters' reference images into a video clip. Prices are what one call costs us in
 * USD; the credit rates in lib/plans.ts are derived from them, so an engine's prices must match its provider.
 */

export type Aspect = "9:16" | "16:9";
type ImageMime = "image/jpeg" | "image/png";
export type ImageData = { data: Buffer; mime: ImageMime };

/** Draft is a cheap low-resolution try to check the action; final is what gets published. */
export const VIDEO_QUALITIES = ["draft", "final"] as const;
export type VideoQuality = (typeof VIDEO_QUALITIES)[number];

export interface ImageEngine {
  /** USD per generated image. */
  usdPerImage: number;
  /** Draw one portrait (3:4) image from the prompt. */
  generate(prompt: string): Promise<ImageData>;
}

/** A character appearing in a shot: its name (as the prompt calls it) and its reference image. */
type ShotCharacter = { name: string; image: ImageData };

export interface VideoEngine {
  /** Shot length limits, whole seconds. */
  minSec: number;
  maxSec: number;
  /** Characters with reference images per shot; more characters can still be described in words. */
  maxCharacters: number;
  /** USD per second of output video at each quality. */
  usdPerSecond: Record<VideoQuality, number>;
  /** USD per reference image sent with a request. */
  usdPerReference: number;
  /** Generate an MP4 (with its own sound) of the shot. */
  generate(req: { prompt: string; characters: ShotCharacter[]; aspect: Aspect; durationSec: number; quality: VideoQuality }): Promise<Buffer>;
}
