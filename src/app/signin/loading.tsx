/**
 * The sign-in page's own loading screen: just the plain background. Without it, the app-wide loading screen
 * (side menu + grey boxes) showed for a moment before the sign-in card, to people who are not signed in.
 */
export default function SigninLoading() {
  return <div className="signin-page" aria-busy="true" />;
}
