// Importing this file maps `gpui-kit`, `gpui` and `gpui-base` to the recording stand-ins for every module imported after it.
import { register } from "node:module";

register("./resolve-hook.ts", import.meta.url);
