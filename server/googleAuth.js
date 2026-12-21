import { OAuth2Client } from "google-auth-library";

const client = new OAuth2Client();

export function getGoogleClientId() {
  return process.env.GOOGLE_CLIENT_ID || "";
}

// Verifies a Google Identity Services ID token and returns the verified account email and name.
export async function verifyGoogleCredential(credential) {
  const ticket = await client.verifyIdToken({
    idToken: credential,
    audience: getGoogleClientId(),
  });
  const payload = ticket.getPayload();
  if (!payload?.email || !payload.email_verified) {
    throw Object.assign(new Error("Your Google account email is not verified."), { status: 401 });
  }
  return {
    email: payload.email.toLowerCase(),
    name: payload.name || payload.email,
  };
}
