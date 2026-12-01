import { createAuthClient } from "better-auth/react";
import { emailOTPClient } from "better-auth/client/plugins";
import { AUTH_BASE_PATH } from "./auth-routes";

export const authClient = createAuthClient({
  basePath: AUTH_BASE_PATH,
  plugins: [emailOTPClient()],
});

export const { signOut, useSession } = authClient;
