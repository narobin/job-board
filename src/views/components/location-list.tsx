import type { FC } from "hono/jsx";
import type { LocationStateGroup } from "../../extract/locations.ts";

interface LocationStateGroupsProps {
  groups: LocationStateGroup[];
}

export const LocationStateGroups: FC<LocationStateGroupsProps> = ({ groups }) => (
  <dl class="loc-state-list">
    {groups.map((group) => (
      <div class={`loc-state-row ${group.isOhio ? "is-ohio" : group.isFocus ? "is-focus" : ""}`}>
        <dt>
          <span class="loc-state-code">{group.label}</span>
          {group.entries.length > 1 && <span class="loc-state-count">{group.entries.length}</span>}
        </dt>
        <dd>{group.entries.join(" · ")}</dd>
      </div>
    ))}
  </dl>
);
