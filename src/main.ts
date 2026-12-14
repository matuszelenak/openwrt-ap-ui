import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { setSession } from './lib/ubus';
import { consumeHandoff } from './lib/mgmt';
import { pendingHandoff, route } from './lib/stores';

// Arriving here from a management-address change: adopt the session that
// applied it (so `uci confirm` is accepted) before the app restores sessions.
const handoff = consumeHandoff(setSession);
if (handoff) {
  pendingHandoff.set(handoff);
  route.set('mgmt');
}

const app = mount(App, { target: document.getElementById('app')! });

export default app;
