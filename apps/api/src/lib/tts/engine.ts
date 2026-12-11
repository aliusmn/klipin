/** The contract every text-to-speech engine implements: speak a text in one language, with a voice of one gender, in a style. */

export type TtsLang = "id" | "en";
export type TtsGender = "female" | "male";

/** "plain": an ordinary read (a clip's opening voice-over) · "story": slower and brighter, like reading to a child. */
export const TTS_STYLES = ["plain", "story"] as const;
export type TtsStyle = (typeof TTS_STYLES)[number];

export type SpeechRequest = { text: string; lang: TtsLang; gender: TtsGender; style: TtsStyle };

export interface TtsEngine {
  /** Speak the request into `out`, in any audio format ffmpeg reads. */
  speak(req: SpeechRequest, out: string): Promise<void>;
}
