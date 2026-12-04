import { Home, Users } from "lucide-react";
import { animals, type Animal } from "../../shared/friends/types.js";
import { t } from "../i18n/t.js";
import { Pip } from "../screens/Pip.js";
import { ProfileAvatar } from "../screens/ProfileScreens.js";
import { Button } from "../ui/Button.js";
import { IconButton } from "../ui/IconButton.js";
import { Tile } from "../ui/Tile.js";

export function FriendStartScreen({
  animal,
  onAnimal,
  onInvite,
  onCode,
  onHome,
}: {
  animal?: Animal;
  onAnimal: (animal: Animal) => void;
  onInvite: () => void;
  onCode: () => void;
  onHome: () => void;
}) {
  return (
    <main className="pp-app pp-hero pp-friend-start">
      <IconButton
        className="pp-friend-start__home"
        label={t("friends.home")}
        onPress={onHome}
      >
        <Home aria-hidden="true" />
      </IconButton>
      <Pip mood="cheering" className="pp-friend-start__pip" />
      <h1>{t("friends.play")}</h1>
      <p>{t("friends.pickAnimal")}</p>
      <div className="pp-friend-start__animals">
        {animals.map((option) => (
          <Tile
            key={option}
            selected={animal === option}
            onPress={() => onAnimal(option)}
          >
            <ProfileAvatar avatar={option} />
            {t(`library.avatar.${option}`)}
          </Tile>
        ))}
      </div>
      <div className="pp-friend-start__actions">
        <Button size="hero" disabled={!animal} onPress={onInvite}>
          <Users aria-hidden="true" />
          {t("friends.invite")}
        </Button>
        <Button kind="plain" disabled={!animal} onPress={onCode}>
          {t("friends.haveCode")}
        </Button>
      </div>
    </main>
  );
}
