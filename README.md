"# medaisuite

## Workspace deployment mode

Set `WORKSPACES_ENABLED=true` on the shared hosted installation to allow users to
register a workspace. The first account is its administrator; that administrator
can add and manage workspace members from User Management. Public booking links
for a hosted workspace use `/book?workspace=<workspace-slug>`.

Set `WORKSPACES_ENABLED=false` for a self-hosted, single-organization
installation. Workspace registration and workspace selection are hidden, and
existing clinic accounts continue to use the single default workspace.

The server creates the default workspace and associates existing records with
it when it starts. Back up the database before deploying this schema migration."
"# medaisuite" 
