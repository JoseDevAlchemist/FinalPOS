/*
 * Phone layout for modal dialogs: full screen, with the main action pinned to
 * the bottom above the home indicator. Every class uses the screen-only
 * `phone:` variant (see globals.css), so tablets, desktops and printing keep
 * the centred card.
 */

/** The <dialog> itself. Its content becomes a column filling the screen. */
export const phoneFullScreen =
  "phone:h-dvh phone:max-h-none phone:w-full phone:max-w-none phone:rounded-none phone:border-0 phone:px-4 phone:pt-[max(1rem,env(safe-area-inset-top))] phone:pb-0 phone:open:flex phone:open:flex-col";

/** A wrapper between the dialog and the actions, passing the full height down. */
export const phoneFill = "phone:flex phone:flex-1 phone:flex-col";

/** The action bar: pushed to the bottom, and stays there while content scrolls. */
export const phoneActions =
  "phone:sticky phone:bottom-0 phone:z-10 phone:-mx-4 phone:mt-auto phone:border-t phone:border-border phone:bg-card phone:px-4 phone:pt-3 phone:pb-[max(1rem,env(safe-area-inset-bottom))]";
