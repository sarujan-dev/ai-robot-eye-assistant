/** The two robot characters. Each tablet remembers its choice; the choice sets the look and the voice. */
export type Robot = "boy" | "girl";
export type RobotVoice = "male" | "female";

export const ROBOTS: readonly Robot[] = ["boy", "girl"];

/** Boy Robot speaks with the male voice, Girl Robot with the female voice (where the language has one). */
export const ROBOT_VOICE: Record<Robot, RobotVoice> = { boy: "male", girl: "female" };
