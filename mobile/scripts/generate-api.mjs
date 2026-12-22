import { readFile, writeFile } from 'node:fs/promises';
import openapiTS, { astToString } from 'openapi-typescript';

const contract = JSON.parse(await readFile(new URL('../../contracts/openapi.json', import.meta.url), 'utf8'));
const paths = {};
// Select paths, then walk references without rewriting any schema or operation.
for (const suffix of [
  'auth/captcha-config', 'auth/login', 'auth/login/request-code', 'auth/login/verify-code', 'auth/logout', 'auth/refresh',
  'auth/register', 'auth/register/verify', 'auth/set-password', 'auth/resend-code', 'auth/password-reset/request',
  'auth/verify-code', 'auth/password-reset/confirm', 'users/me', 'users/me/onboarding',
  'programs', 'programs/{program_id}', 'programs/{program_id}/share', 'programs/{program_id}/share-booking', 'exercises',
  'exercises/categories', 'exercises/{exercise_id}', 'exercises/{exercise_id}/favorite',
  'exercises/{exercise_id}/media/link', 'exercises/{exercise_id}/media', 'exercises/{exercise_id}/media/{media_id}',
  'clients', 'clients/my-trainer', 'clients/{client_id}', 'clients/{client_id}/unlink',
  'clients/{client_id}/archive', 'clients/{client_id}/unarchive', 'clients/{client_id}/trainer-fields',
  'analytics/dashboard', 'analytics/strength-exercises', 'analytics/workouts/series', 'analytics/workouts/series-by-exercise',
  'analytics/anthropometry/series', 'analytics/photos/dates', 'analytics/photos/compare',
  'calendar/month', 'calendar/events', 'calendar/events/{event_id}',
  'measurements', 'measurements/{measurement_id}', 'measurements/custom-fields',
  'measurements/{measurement_id}/photos', 'measurements/{measurement_id}/photos/{kind}',
  'measurements/{measurement_id}/photos/{kind}/content',
  'link-requests', 'link-requests/{request_id}', 'link-requests/{request_id}/accept', 'link-requests/{request_id}/decline',
  'subscriptions/status', 'workouts/sessions', 'workouts/sessions/{session_id}', 'workouts/sessions/sync', 'workouts/sessions/sync/scoped', 'workouts/sessions/{session_id}/summary',
  'workouts/sets/{set_id}', 'workouts/history/by-variant/{variant_id}', 'workouts/history/by-exercise/{exercise_id}',
  'users/me/change-password', 'users/me/login-method', 'users/me/login-method/request-code', 'users/me/settings',
  'users/me/contact/change-request', 'users/me/contact/change-confirm', 'users/me/contact/verify-request', 'users/me/contact/verify-confirm',
  'users/me/delete-request', 'users/me/delete-confirm', 'notifications/push-token',
  'notifications', 'notifications/read', 'notifications/read-all', 'notifications/settings', 'subscriptions/activate',
  'subscriptions/auto-renew', 'referrals/me',
  'support/tickets', 'support/tickets/{ticket_id}', 'support/tickets/{ticket_id}/replies',
]) {
  const path = `/api/v1/${suffix}`;
  if (!contract.paths[path]) throw new Error(`Missing contract path: ${path}`);
  paths[path] = contract.paths[path];
}
const components = {};
function visit(value) {
  if (value === null || typeof value !== 'object') return;
  const ref = value.$ref?.match(/^#\/components\/([^/]+)\/([^/]+)$/);
  if (value.$ref && !ref) throw new Error(`Unsupported ref: ${value.$ref}`);
  if (ref) include(ref[1], ref[2]);
  Object.values(value).forEach(visit);
}
function include(section, name) {
  const bucket = components[section] ??= {};
  if (Object.hasOwn(bucket, name)) return;
  const component = contract.components[section]?.[name];
  if (!component) throw new Error(`Missing component ${section}/${name}`);
  bucket[name] = component;
  visit(component);
}
visit(paths);
include('securitySchemes', 'HTTPBearer');
const generated = '// Generated from contracts/openapi.json by pnpm --filter dopafit-mobile codegen. Do not edit.\n'
  + astToString(await openapiTS({ ...contract, paths, components }));
const output = new URL('../src/data/api/schema.d.ts', import.meta.url);
if (process.argv.includes('--check')) {
  if (generated !== await readFile(output, 'utf8')) throw new Error('Generated API types are stale');
} else {
  await writeFile(output, generated);
}
