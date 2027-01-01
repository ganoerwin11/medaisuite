# medaisuite

## Workspace deployment mode

Set `WORKSPACES_ENABLED=true` on the shared hosted installation to allow users to
register a workspace. The first account is its administrator; that administrator
can add and manage workspace members from User Management. Public booking links
for a hosted workspace use `/book?workspace=<workspace-slug>`.
An existing account can belong to multiple workspaces with a different role in
each; members can switch workspaces from the app's workspace selector.

Set `WORKSPACES_ENABLED=false` for a self-hosted, single-organization
installation. Workspace registration and workspace selection are hidden, and
existing clinic accounts continue to use the single default workspace.

The server creates the default workspace and associates existing records with
it when it starts. Existing accounts are migrated into memberships for their
current workspace, preserving their roles and doctor assignments. Back up the
database before deploying this schema migration.

## Workspace Twilio setup

Workspace administrators configure the Twilio Account SID, Auth Token, and test
destination in the receptionist configuration screen. The Auth Token is
encrypted in PostgreSQL with `WORKSPACE_SECRETS_KEY`; generate a 32-byte
hexadecimal key and set it on the server before saving credentials. Keep this
key stable and configure the same key on every server instance; previously saved
credentials cannot be decrypted if it changes. Store a secure backup of it. The
workspace's inbound phone number is set as the shared main line. Copy the webhook
URL shown in the app into the Twilio phone-number configuration.
