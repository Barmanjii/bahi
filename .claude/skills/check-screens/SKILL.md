---
name: check-screens
description: Check a front end change in Bahi on every page, size, theme and book style. Use after editing anything in web/src.
---

1. Run `npm run demo` and open <http://localhost:4321>.
2. Check the changed page at 1360x900 and 390x844, in light and dark.
3. Check it in the `Bahi khata`, `School notebook` and `Digital` designs, under Settings.
4. Look for horizontal scrolling, clipped names, amounts that do not line up, and text below 4.5:1 contrast.
5. Use the keyboard only: every control must be reachable, with a visible focus ring, and Escape must close dialogs.
6. Run `npm run test:browser`. Add a test for any new task a user can do.
7. If the Month or Settings page changed, replace the images in `docs/`. Use sample data only.
