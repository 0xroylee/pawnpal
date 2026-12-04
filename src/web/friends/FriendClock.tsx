import type { Animal } from "../../shared/friends/types.js";
import { ProfileAvatar } from "../screens/ProfileScreens.js";

export function FriendClock({
  animal,
  remaining,
}: {
  animal?: Animal;
  remaining: number;
}) {
  const seconds = Math.ceil(remaining / 1000);
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <span className="pp-friend-clock">
      <span
        className={`pp-friend-clock__avatar${animal ? "" : " pp-friend-clock__avatar--empty"}`}
      >
        {animal && <ProfileAvatar avatar={animal} />}
        <svg
          className="pp-friend-clock__ring"
          viewBox="0 0 48 48"
          aria-hidden="true"
        >
          <circle className="pp-friend-clock__track" cx="24" cy="24" r="22" />
          <circle
            className="pp-friend-clock__progress"
            cx="24"
            cy="24"
            r="22"
            pathLength="100"
            strokeDasharray={`${Math.max(0, Math.min(100, remaining / 300))} 100`}
          />
        </svg>
      </span>
      <span className="pp-friend-clock__time">{time}</span>
    </span>
  );
}
