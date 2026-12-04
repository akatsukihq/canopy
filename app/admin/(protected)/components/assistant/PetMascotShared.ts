export type CompanionMood = "idle" | "composing" | "thinking" | "approval" | "done" | "error";
export type CompanionDisplayMode = "pet" | "mini";
export type CompanionDragDirection = "left" | "right" | null;
export type CompanionPetReaction = "none" | "petted" | "excited" | "peek";
export type AmbientIdleState =
  "calm" | "lookAround" | "hop" | "wave" | "stretch" | "groove" | "curious" | "sleepy" | "waking";

export const INK = "#111214";

export type CreatureBodyProps = {
  uid: string;
  mood: CompanionMood;
  lookUp: boolean;
  hovered: boolean;
  dragging: boolean;
  dragDirection: CompanionDragDirection;
  reaction: CompanionPetReaction;
  ambientState: AmbientIdleState;
  typingGazeX: number;
  allowLively: boolean;
  reducedMotion: boolean;
};

export type CreatureDeskProps = {
  uid: string;
  deskPhase: "typing" | "smiling" | "cheer";
  isPetted: boolean;
  isTyping: boolean;
  isCheering: boolean;
  reducedMotion: boolean;
};

export type CreatureCompactProps = {
  uid: string;
  mood: CompanionMood;
  lookUp: boolean;
  reducedMotion: boolean;
};

export function clampGaze(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}
