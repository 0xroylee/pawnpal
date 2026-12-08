import type { ComponentProps, ReactElement } from "react";
import {
  Button,
  ButtonGroup,
  IconButton,
  BlockStack,
  InlineStack,
  Card,
  Tile,
} from "../../src/web/ui/index.js";
type Keys<T> = T extends unknown ? keyof T : never;
type Row = readonly [string, string, string, string];
type MissingKeys<T, R extends readonly Row[]> = Exclude<Keys<T>, R[number][0]> extends never ? unknown : { missingKeys: Exclude<Keys<T>, R[number][0]> };
type ExtraKeys<T, R extends readonly Row[]> = Exclude<R[number][0], Keys<T>> extends never ? unknown : { extraKeys: Exclude<R[number][0], Keys<T>> };
function propsFor<T>() {
  return <const R extends readonly Row[]>(rows: R & MissingKeys<T, R> & ExtraKeys<T, R>) => rows;
}
type Component = {
  id: string;
  name: string;
  summary: string;
  description: string;
  props: readonly Row[];
  examples: { title: string; element: ReactElement }[];
  bestPractices: string[];
  limitations: string[];
};
type Category = {
  id: string;
  title: string;
  description: string;
  components: Component[];
};
const icon = (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
  >
    <circle cx="12" cy="12" r="8" />
    <path d="M8 12h8M12 8v8" />
  </svg>
);
export const categories: Category[] = [
  {
    id: "actions",
    title: "Actions",
    description: "Controls for choosing what happens next.",
    components: [
      {
        id: "button",
        name: "Button",
        summary: "Triggers an action or opens a link.",
        description: "Choose a kind and size to match the action.",
        props: propsFor<ComponentProps<typeof Button>>()([
          [
            "kind",
            "primary | secondary | plain",
            "primary",
            "Action emphasis.",
          ],
          [
            "appearance",
            "critical | reward",
            "none",
            "Color for critical or reward actions.",
          ],
          ["size", "regular | compact | hero", "regular", "Button size."],
          ["disabled", "boolean", "false", "Disables a button."],
          ["pressed", "boolean", "none", "Exposes toggle state."],
          [
            "accessibilityLabel",
            "string",
            "none",
            "Overrides the accessible name.",
          ],
          ["describedBy", "string", "none", "ID of a description."],
          ["submit", "boolean", "false", "Submits a form."],
          [
            "to",
            "string",
            "none",
            "Supplying any string for to, including an empty string, selects the link type, so onPress, disabled, pressed and submit are TypeScript errors. Only a non-empty string renders an anchor; an empty string renders a button.",
          ],
          ["onPress", "() => void", "none", "Runs when pressed."],
          ["className", "string", "none", "Additional classes."],
          ["children", "ReactNode", "required", "Button content."],
        ]),
        examples: [
          { title: "Primary", element: <Button>Continue</Button> },
          {
            title: "Secondary",
            element: <Button kind="secondary">Show me</Button>,
          },
          {
            title: "Plain",
            element: <Button kind="plain">Keep my move</Button>,
          },
          {
            title: "Reward",
            element: <Button appearance="reward">Collect</Button>,
          },
          {
            title: "Critical",
            element: <Button appearance="critical">Give up</Button>,
          },
          {
            title: "Compact",
            element: (
              <Button kind="secondary" size="compact">
                Back
              </Button>
            ),
          },
          { title: "Hero", element: <Button size="hero">Play!</Button> },
          { title: "Disabled", element: <Button disabled>Continue</Button> },
          { title: "Link", element: <Button to="#catalog">Explore</Button> },
          { title: "With icon", element: <Button>{icon} Continue</Button> },
        ],
        bestPractices: [
          "Use one primary action per view.",
          "Label actions with a verb.",
          "Use hero only for the single Play! action.",
          "Use plain for low-importance actions like Keep my move.",
        ],
        limitations: [
          "Button has no width prop; width comes from the layout. Appearance overrides kind colour; hero forces the primary look regardless of kind or appearance.",
          "With the app's default tokens, the phone query is (max-width: 599px), (orientation: landscape) and (max-height: 500px). Standalone primary, reward, critical and secondary have a 56 px minimum; plain has a 48 px minimum.",
          "Outside that query, standalone primary, reward, critical and secondary have a 72 px minimum; plain has a 60 px minimum. Hero has an 88 px minimum, or 56 px on phones. Compact has a 60 px minimum, or 48 px on phones, for any kind. With the app's default tokens, hero text is 32 px on tablets and desktops and 24 px on phones.",
        ],
      },
      {
        id: "icon-button",
        name: "IconButton",
        summary: "Shows an icon-only action.",
        description: "Use for familiar actions that fit an icon.",
        props: propsFor<ComponentProps<typeof IconButton>>()([
          ["label", "string", "required", "Accessible name."],
          ["onPress", "() => void", "none", "Runs when pressed."],
          ["disabled", "boolean", "false", "Disables the button."],
          ["pressed", "boolean", "none", "Sets aria-pressed for a toggle button."],
          ["className", "string", "none", "Additional classes."],
          ["children", "ReactNode", "required", "An icon marked aria-hidden."],
        ]),
        examples: [
          {
            title: "Sound",
            element: (
              <IconButton label="Sound">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M4 9v6h4l5 4V5L8 9zM16 9a5 5 0 0 1 0 6" />
                </svg>
              </IconButton>
            ),
          },
          {
            title: "Settings",
            element: (
              <IconButton label="Settings">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2" />
                </svg>
              </IconButton>
            ),
          },
        ],
        bestPractices: ["Always provide a label."],
        limitations: [
          "Use an icon only.",
          "With the app's default tokens, the base size is 60 px square on tablets and desktops and 48 px on phones; contextual classes can override it.",
        ],
      },
      {
        id: "button-group",
        name: "ButtonGroup",
        summary: "Groups related actions.",
        description: "Arrange related Buttons together; on phones direct Button children appear main first, then secondary, then plain.",
        props: propsFor<ComponentProps<typeof ButtonGroup>>()([
          ["align", "start | center | end", "start", "Row alignment."],
          ["as", "div | nav", "div", "Container element."],
          ["label", "string", "none", "Accessible label for nav only."],
          ["className", "string", "none", "Additional classes."],
          ["children", "ReactNode", "required", "Actions to group."],
        ]),
        examples: [
          {
            title: "Coach actions",
            element: (
              <ButtonGroup>
                <Button kind="plain">Keep my move</Button>
                <Button kind="secondary">Show me</Button>
                <Button>Try again</Button>
              </ButtonGroup>
            ),
          },
          {
            title: "Two actions",
            element: (
              <ButtonGroup>
                <Button kind="secondary">Back</Button>
                <Button>Continue</Button>
              </ButtonGroup>
            ),
          },
        ],
        bestPractices: [
          "Use only Buttons as direct children. Put the main action last in the DOM when reading order calls for it; phones move it first visually among direct Buttons.",
          "Use at most one primary action per group.",
        ],
        limitations: [
          "With the app's default tokens, the phone query is (max-width: 599px), (orientation: landscape) and (max-height: 500px). Direct .pp-btn children become full-width: primary, reward, critical and hero share the first slot with a 56 px minimum, followed by secondary and plain with 48 px minimums.",
          "Other direct children, including an IconButton or a wrapper, keep order 0 and their DOM order relative to each other, appearing before direct Buttons on phones. They do not receive the direct Button rules; tab order follows the DOM, not visual order.",
          "On tablets and desktops the actions wrap in a row.",
        ],
      },
    ],
  },
];

const common = [
  ["className", "string", "none", "Additional classes."],
  ["children", "ReactNode", "required", "Content."],
] as const;
type Spacing = NonNullable<ComponentProps<typeof BlockStack>["spacing"]>;
const spacingValues = {
  none: ["none (0)", 0],
  extraTight: ["--pp-space-2", 8],
  tight: ["--pp-space-3", 12],
  base: ["--pp-space-4", 16],
  loose: ["--pp-space-6", 24],
  extraLoose: ["--pp-space-8", 32],
} as const satisfies Record<Spacing, readonly [string, number]>;
const spaces = Object.keys(spacingValues) as Spacing[];
categories.push({
  id: "layout",
  title: "Layout and structure",
  description: "Arrange and group content.",
  components: [
    {
      id: "block-stack",
      name: "BlockStack",
      summary: "Stacks children vertically.",
      description: "Apply one spacing value to every child.",
      props: propsFor<ComponentProps<typeof BlockStack>>()([
        ["spacing", "Spacing", "base", "Gap between children."],
        [
          "inlineAlignment",
          "start | center | end | stretch",
          "stretch",
          "Cross-axis alignment.",
        ],
        ["padding", "Spacing", "none", "Container padding."],
        ["as", "div | section | nav", "div", "Container element."],
        ...common,
      ]),
      examples: [
        ...spaces.map((spacing) => ({
          title: spacing,
          element: (
            <BlockStack spacing={spacing}>
              <Button>One</Button>
              <Button>Two</Button>
              <Button>Three</Button>
            </BlockStack>
          ),
        })),
        {
          title: "Centered",
          element: (
            <BlockStack inlineAlignment="center">
              <Button>One</Button>
              <Button>Two</Button>
            </BlockStack>
          ),
        },
        {
          title: "Padded",
          element: (
            <BlockStack padding="loose">
              <Button>One</Button>
            </BlockStack>
          ),
        },
      ],
      bestPractices: [
        "Use spacing names, not pixels.",
        "Use the same gap between all children.",
      ],
      limitations: [
        "One gap applies to all children; per-child and responsive spacing are not supported.",
      ],
    },
    {
      id: "inline-stack",
      name: "InlineStack",
      summary: "Arranges children in a row.",
      description: "Children wrap by default.",
      props: propsFor<ComponentProps<typeof InlineStack>>()([
        ["spacing", "Spacing", "base", "Gap between children."],
        [
          "blockAlignment",
          "start | center | end | baseline",
          "center",
          "Cross-axis alignment.",
        ],
        ["inlineAlignment", "start | center | end", "start", "Row alignment."],
        ["wrap", "boolean", "true", "Wrap children."],
        ["as", "div | section | nav", "div", "Container element."],
        ...common,
      ]),
      examples: [
        {
          title: "Wrapping row",
          element: (
            <InlineStack>
              <Button>One</Button>
              <Button>Two</Button>
              <Button>Three</Button>
            </InlineStack>
          ),
        },
      ],
      bestPractices: ["Use named spacing values."],
      limitations: [
        "One gap applies to all children.",
        "Children wrap by default.",
      ],
    },
    {
      id: "card",
      name: "Card",
      summary: "Groups content in a bordered surface.",
      description: "Cards have a line and no edge.",
      props: propsFor<ComponentProps<typeof Card>>()([
        ["as", "div | section", "div", "Container element."],
        ["padding", "Spacing", "24 px", "Omit padding for the card’s own 24 px with the app’s default tokens; padding takes a Spacing name (none to extraLoose), and 24 px itself is not an argument."],
        ["labelledBy", "string", "none", "Heading ID; only with section."],
        ...common,
      ]),
      examples: [
        {
          title: "Card",
          element: (
            <Card>
              <h5>Heading</h5>
              <p>Card content</p>
            </Card>
          ),
        },
        ...(["tight", "extraLoose"] as const).map((padding) => ({
          title: padding,
          element: <Card padding={padding}>Card content</Card>,
        })),
      ],
      bestPractices: ["Use a section and heading to label a distinct region."],
      limitations: [
        "A card has a line and no edge; only pressable things have an edge.",
      ],
    },
    {
      id: "tile",
      name: "Tile",
      summary: "Offers a pressable choice.",
      description: "Choose a variant for the choice.",
      props: propsFor<ComponentProps<typeof Tile>>()([
        ["variant", "choice | level | profile", "choice", "Tile style."],
        ["selected", "boolean", "none", "Pressed state."],
        ["disabled", "boolean", "false", "Disables the tile."],
        ["accessibilityLabel", "string", "none", "Accessible name."],
        ["level", "Difficulty", "none", "Level attribute."],
        ["onPress", "() => void", "required", "Press handler."],
        ...common,
      ]),
      examples: [
        {
          title: "Choices",
          element: (
            <InlineStack>
              <Tile selected onPress={() => {}}>
                White
              </Tile>
              <Tile selected={false} onPress={() => {}}>
                Black
              </Tile>
              <Tile selected={false} onPress={() => {}}>
                Random
              </Tile>
            </InlineStack>
          ),
        },
        {
          title: "Level",
          element: (
            <Tile variant="level" level={1} onPress={() => {}}>
              Level 1
            </Tile>
          ),
        },
        {
          title: "Profile",
          element: (
            <Tile variant="profile" onPress={() => {}}>
              Player
            </Tile>
          ),
        },
      ],
      bestPractices: ["Use tiles to pick one among several choices."],
      limitations: [
        "A tile exposes aria-pressed only when selected is given.",
        "Tiles do not accept text input. These are static bare variants; Setup adds inner parts such as the avatar, name and meter.",
      ],
    },
  ],
});
categories.push({
  id: "foundations",
  title: "Foundations",
  description: "Shared design values.",
  components: [
    {
      id: "spacing",
      name: "Spacing scale",
      summary: "Six named spacing values.",
      description: "Use these values for stack gaps and padding with the app’s default tokens.",
      props: spaces.map((name) => [
        name,
        spacingValues[name][0],
        `${spacingValues[name][1]} px`,
        "Stack gap or padding.",
      ]),
      examples: spaces.map((spacing) => ({
        title: spacing,
        element: (
          <BlockStack spacing={spacing}>
            <div className="kit-spacing-box">One</div>
            <div className="kit-spacing-box">Two</div>
          </BlockStack>
        ),
      })),
      bestPractices: ["Use named values for consistent spacing."],
      limitations: ["Spacing does not change responsively."],
    },
  ],
});
// source "app": a screen renders the base class (checked by tests/e2e/kit.spec.ts).
// source "kit": a hand-written specimen in kit.html that no screen renders today.
export const patterns = [
  ["Feedback panel", "Shows coaching feedback.", ".pp-feedback", "#pattern-feedback", "app"],
  ["Coach bubble", "Displays Pip’s message.", ".pp-bubble", "#pattern-bubble", "app"],
  ["Grade chip", "Labels a move grade.", ".pp-grade", "#pattern-grade", "app"],
  ["Player bar", "Shows a player’s details.", ".pp-player", "#pattern-player", "app"],
  ["Stat tile", "Displays a game statistic.", ".pp-stat", "#pattern-stats", "app"],
  ["Suggestion banner", "Offers a suggestion.", ".pp-suggest", "#pattern-suggestion", "app"],
  ["Stars and badges", "Shows rewards.", ".pp-badge", "#pattern-badges", "kit"],
  ["Progress", "Shows progress.", ".pp-progress", "#pattern-stats", "kit"],
  ["Timeline", "Shows game moments.", ".pp-timeline", "#pattern-suggestion", "kit"],
] as const;
