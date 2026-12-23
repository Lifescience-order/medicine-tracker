// The front door. Sends every request to the login check in gate.js.
import { onRequest } from './gate.js';

export default {
  fetch: (request, env) => onRequest({ request, env, next: () => env.ASSETS.fetch(request) })
};
