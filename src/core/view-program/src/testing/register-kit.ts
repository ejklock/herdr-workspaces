// Importing this file maps `gpui-kit`, `gpui` and `gpui-base` to the recording stand-ins for every module imported after it.
// The hook runs in this thread and at once (`registerHooks`), so no hooks thread is started and Node prints no deprecation.
import { registerHooks } from "node:module";
import { resolve } from "#view-program/testing/resolve-hook.ts";

registerHooks({ resolve });
