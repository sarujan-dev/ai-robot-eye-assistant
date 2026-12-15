/**
 * The two robots: Cara (first card, cyan eyes) and Mira (second card). Each tablet remembers its choice; the choice
 * sets the look, the name the robot uses and its voice (both female). The ids "boy"/"girl" are kept so tablets keep
 * their saved choice.
 */
export type Robot = "boy" | "girl";
export type RobotVoice = "cara" | "mira";

export const ROBOTS: readonly Robot[] = ["boy", "girl"];

/** The robot the server answers as (its name and voice). */
export const ROBOT_VOICE: Record<Robot, RobotVoice> = { boy: "cara", girl: "mira" };
