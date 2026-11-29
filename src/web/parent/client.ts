import { backend } from "../backend/index.js";

export type {
  BrainSettings,
  BrainStatus,
  BrainTest,
  ModelList,
  ParentStatus,
  TabletSettings,
} from "../backend/types.js";
export const parent = backend.parent;
export const localNetwork = backend.network;
export const coachApi = backend.coach;
