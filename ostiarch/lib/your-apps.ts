// The old "⌂ Your apps" address (0.8.0). Both apps still link to /account#your-apps, which meant the launch pad.
// The hash never reaches the server, so components/YourAppsRedirect asks this, in the browser, where to go.
// Pure, so the rule is tested without a browser (your-apps.test.ts). Exactly "#your-apps" moves to Apps; anything else stays.
export function yourAppsTarget(hash: string): '/' | null {
  return hash === '#your-apps' ? '/' : null;
}
