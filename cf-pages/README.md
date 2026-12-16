# Pages front door (pages.dev address) for the relay
1. Cloudflare dashboard -> Workers & Pages -> Create -> Pages -> Import an existing Git repository -> claude-krillion
2. Build settings: framework None, build command empty, build output directory: cf-pages   -> Save and Deploy
3. The project -> Settings -> Bindings (or Functions) -> Add -> Service binding: variable name RELAY, service claude-krillion, environment production -> Save
4. Deployments -> Retry deployment (so the binding is picked up). Open https://<project>.pages.dev/ping -> "pong".
