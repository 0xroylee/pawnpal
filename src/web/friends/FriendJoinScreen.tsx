import { Home } from "lucide-react";
import { IconButton } from "../ui/IconButton.js";
import { animals, type Animal } from "../../shared/friends/types.js";
import { t } from "../i18n/t.js";
import { ProfileAvatar } from "../screens/ProfileScreens.js";
import { Button } from "../ui/Button.js";
import { Tile } from "../ui/Tile.js";

export function FriendJoinScreen({
  host,
  animal,
  joining,
  reconnecting,
  onAnimal,
  onJoin,
  onHome,
}: {
  host: Animal;
  animal?: Animal;
  joining: boolean;
  reconnecting?: boolean;
  onAnimal: (animal: Animal) => void;
  onJoin: () => void;
  onHome: () => void;
}) {
  const name = t(`library.avatar.${host}`);
  return (
    <main className="pp-app pp-hero pp-friend-start">
      <IconButton
        className="pp-friend-start__home"
        label={t("friends.home")}
        onPress={onHome}
      >
        <Home aria-hidden="true" />
      </IconButton>
      <div className="pp-friend-versus">
        <div>
          <ProfileAvatar avatar={host} />
          {name}
        </div>
        <span>{t("friends.versus")}</span>
        <div>
          <span className="pp-friend-versus__unknown">?</span>
          {t("friends.you")}
        </div>
      </div>
      <h1>{t("friends.invited", { animal: name })}</h1>
      <p>{t("friends.pickYourAnimal")}</p>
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
      {reconnecting && <p role="status">{t("friends.reconnecting")}</p>}
      <div className="pp-friend-start__actions">
        <Button size="hero" disabled={!animal || joining} onPress={onJoin}>
          {t("friends.joinGame")}
        </Button>
      </div>
    </main>
  );
}
