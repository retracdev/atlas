import { AtlasToolError, defineAction, defineAtlasTool, type AtlasToolContext } from "../sdk.ts";

/** Longer than any wait for the user inside the browser, which answers by itself before this. */
const TIMEOUT_MS = 10 * 60_000;

const browserOf = (context: AtlasToolContext) => {
  if (context.browser === undefined) {
    throw new AtlasToolError("unavailable", "Atlas Browser is not available on this server.");
  }
  return context.browser;
};

export default defineAtlasTool(({ Schema }) => {
  const Tab = Schema.optional(
    Schema.String.check(Schema.isMaxLength(16)).annotate({
      description: "A tab id such as t2. Leave it out for the current tab.",
    }),
  );
  const Pixel = Schema.optional(
    Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1e5 })),
  );
  const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));

  const Step = Schema.Struct({
    do: Schema.Literals([
      "click",
      "type",
      "press",
      "select",
      "scroll",
      "hover",
      "drag",
      "wait",
      "navigate",
      "back",
      "forward",
      "refresh",
      "dialog",
    ]),
    target: Schema.optional(
      Text(400).annotate({
        description:
          'The element: a ref from the page content such as d3e12, a role and name such as button "Search", or a field\'s label.',
      }),
    ),
    x: Pixel.annotate({ description: "Screenshot pixel, instead of a target." }),
    y: Pixel,
    toTarget: Schema.optional(Text(400)).annotate({ description: "drag: where to drop." }),
    toX: Pixel,
    toY: Pixel,
    text: Schema.optional(Text(20_000)).annotate({
      description: "type: the field's new text. wait: text to wait for. dialog: a prompt's answer.",
    }),
    append: Schema.optional(Schema.Boolean).annotate({
      description: "type: add to the field's text instead of replacing it.",
    }),
    submit: Schema.optional(Schema.Boolean).annotate({
      description: "type: press Enter afterwards.",
    }),
    key: Schema.optional(Text(40)).annotate({
      description: "press: a key such as Enter, Escape, ArrowDown or Control+A.",
    }),
    values: Schema.optional(Schema.Array(Text(400)).check(Schema.isMaxLength(50))).annotate({
      description: "select: the options to choose, by their text.",
    }),
    direction: Schema.optional(Schema.Literals(["up", "down", "left", "right"])),
    amount: Schema.optional(Schema.Finite).annotate({ description: "scroll: in screens." }),
    clicks: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
    button: Schema.optional(Schema.Literals(["left", "right", "middle"])),
    url: Schema.optional(Text(8_192)).annotate({
      description: "navigate: the address. wait: a part of the address to wait for.",
    }),
    gone: Schema.optional(Schema.Boolean).annotate({
      description: "wait: until the text or target disappears instead.",
    }),
    ms: Schema.optional(Schema.Finite).annotate({
      description: "wait: a fixed time, only when nothing on the page says it is ready.",
    }),
    accept: Schema.optional(Schema.Boolean).annotate({
      description: "dialog: true for OK, false for Cancel.",
    }),
    consequence: Schema.optional(Text(200)).annotate({
      description:
        "What this step would do, when it buys, sends, posts, agrees to, deletes or changes something for real. The user is then asked to approve it.",
    }),
    timeoutMs: Schema.optional(Schema.Finite),
  });

  return {
    id: "browser",
    displayName: "Browser",
    description:
      "A real browser you operate and the user can watch or take over: open sites, click, type, fill in forms, and use accounts the user signed in to.",
    icon: "icon.png",
    mode: "moderate",
    capabilities: ["browser"],
    timeoutMs: TIMEOUT_MS,
    turnContext: async (_input, context) => context.browser?.beginTurn(),
    actions: {
      navigate: defineAction({
        displayName: "Navigate",
        description:
          "Open an address and return the page's content: its text, and each control with a ref to use in act.",
        access: "read",
        input: Schema.Struct({
          url: Text(8_192),
          tab: Tab,
          newTab: Schema.optional(Schema.Boolean),
        }),
        output: Schema.String,
        run: (input, context) => browserOf(context).navigate(input),
      }),
      read: defineAction({
        displayName: "Read",
        description:
          "Read the current page. navigate and act already return the page, so use this for more of a long page, to look something up on it with find, or for an article's full text.",
        access: "read",
        input: Schema.Struct({
          tab: Tab,
          mode: Schema.optional(Schema.Literals(["view", "text"])).annotate({
            description: "view (default): text and controls with refs. text: only the prose.",
          }),
          find: Schema.optional(Text(200)).annotate({
            description: "Only the parts of the view that contain these words.",
          }),
          offset: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1e7 }))),
        }),
        output: Schema.String,
        run: (input, context) => browserOf(context).read(input),
      }),
      act: defineAction({
        displayName: "Act",
        description:
          'Do one or more steps in order, without a model call in between, and return what changed. Plan every step you can already see: filling in a form and searching is one call, e.g. [{"do":"type","target":"d1e4","text":"Ada"},{"do":"select","target":"Country","values":["Norway"]},{"do":"click","target":"button \\"Next\\""},{"do":"wait","text":"Step 2"}]. It stops early when something unexpected happens: a failed step, a new page or tab, a dialog. Put a wait after a step that opens a page you want to continue on. Steps that buy, send, agree, delete or change an account wait for the user\'s approval.',
        access: "external",
        input: Schema.Struct({
          tab: Tab,
          steps: Schema.Array(Step).check(Schema.isMinLength(1), Schema.isMaxLength(30)),
          view: Schema.optional(Schema.Literals(["changes", "page", "none"])).annotate({
            description: "What to return: what changed (default), the whole page, or nothing.",
          }),
        }),
        output: Schema.String,
        run: (input, context) => browserOf(context).act(input),
      }),
      screenshot: defineAction({
        displayName: "Screenshot",
        description:
          "Look at the visible part of the page. Only for what its content cannot tell you: images, charts, maps, canvases, layout, or a control that has no ref.",
        access: "read",
        input: Schema.Struct({ tab: Tab }),
        output: Schema.String,
        run: (input, context) => browserOf(context).screenshot(input),
      }),
      tabs: defineAction({
        displayName: "Tabs",
        description: "List, open, switch to or close tabs. Close the ones you no longer need.",
        access: "read",
        input: Schema.Struct({
          action: Schema.Literals(["list", "open", "switch", "close"]),
          tab: Tab,
        }),
        output: Schema.String,
        run: (input, context) => browserOf(context).tabs(input),
      }),
      ask_user: defineAction({
        displayName: "Ask user",
        description:
          "Hand the browser to the user for something only they may do: signing in, a verification code, a CAPTCHA, card details, choosing a file. Waits until they return control, then returns the page.",
        access: "read",
        input: Schema.Struct({
          reason: Text(500).annotate({
            description:
              "One sentence to the user, such as: Please sign in to your account. I'll continue once you're ready.",
          }),
          kind: Schema.Literals([
            "sign_in",
            "verification",
            "captcha",
            "payment",
            "upload",
            "other",
          ]),
          tab: Tab,
        }),
        output: Schema.String,
        run: (input, context) => browserOf(context).askUser(input),
      }),
    },
  };
});
