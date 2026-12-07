import type { Avatar, Profile } from "../../shared/game/library.js";
import { t } from "../i18n/t.js";

export function playerLabels(
  profiles: readonly Pick<Profile, "id" | "avatar">[],
  animalName: (avatar: Avatar) => string,
): Map<string, string> {
  const counts = new Map<Avatar, number>();
  const labels = new Map<string, string>();
  for (const profile of profiles) {
    const n = (counts.get(profile.avatar) ?? 0) + 1;
    counts.set(profile.avatar, n);
    const animal = animalName(profile.avatar);
    labels.set(
      profile.id,
      n === 1 ? animal : t("library.playerNumbered", { animal, n }),
    );
  }
  return labels;
}
