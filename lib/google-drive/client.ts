import { google } from "googleapis";

import {
  createGoogleDriveAuthorizationClient,
  getGoogleDriveRefreshToken,
} from "../google/oauth.ts";
import { EXTERNAL_TIMEOUTS } from "../server/timeouts.ts";

let driveClient: ReturnType<typeof google.drive> | undefined;
let authClient: InstanceType<typeof google.auth.OAuth2> | undefined;

function getAuthClient() {
  if (!authClient) {
    const auth = createGoogleDriveAuthorizationClient();
    auth.setCredentials({ refresh_token: getGoogleDriveRefreshToken() });
    authClient = auth;
  }
  return authClient;
}

export const googleDriveOAuthClient = new Proxy(
  {} as InstanceType<typeof google.auth.OAuth2>,
  {
    get(_target, property) {
      const client = getAuthClient();
      const value = Reflect.get(client, property, client);
      return typeof value === "function" ? value.bind(client) : value;
    },
  },
);

function getDriveClient() {
  if (!driveClient) {
    google.options({ timeout: EXTERNAL_TIMEOUTS.driveMetadata });
    driveClient = google.drive({
      version: "v3",
      auth: getAuthClient(),
    });
  }
  return driveClient;
}

export const drive = new Proxy({} as ReturnType<typeof google.drive>, {
  get(_target, property) {
    const client = getDriveClient();
    return Reflect.get(client, property, client);
  },
});
