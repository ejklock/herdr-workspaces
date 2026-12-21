// The completion menu's types as the card that draws it reads them. The menu's state is the composer program's model
// (`ui/composer/menu.ts`), moved by its messages; the card only draws what the model says.
export { MENU_ROWS } from "#ui/composer/menu.ts";
export type { MenuKey, MenuPress, MenuRow, MenuView, ReadTicket } from "#ui/composer/menu.ts";
