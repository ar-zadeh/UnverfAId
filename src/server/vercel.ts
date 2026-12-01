// The Vercel Function entry: builds the gateway once per Function instance and exports its Node
// HTTP server. `api/server.ts` re-exports it; Vercel calls the server's request and upgrade
// listeners and never calls `listen`. See vercel-gateway.ts and DEPLOYMENT.md "Vercel".

import type http from 'node:http';
import { createVercelGateway } from './vercel-gateway.js';

const server: http.Server = createVercelGateway().server;

export default server;
