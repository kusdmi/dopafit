import type { paths } from './schema';

type Sync = paths['/api/v1/workouts/sessions/sync']['post'];
export type WorkoutFinish = Sync['requestBody']['content']['application/json'];
export type WorkoutSummary = Sync['responses'][200 | 201]['content']['application/json'];
export type Login = paths['/api/v1/auth/login']['post']['requestBody']['content']['application/json'];
export type LoginResult = paths['/api/v1/auth/login']['post']['responses'][200]['content']['application/json'];
export type Profile = paths['/api/v1/users/me']['get']['responses'][200]['content']['application/json'];
export type ProgramList = paths['/api/v1/programs']['get']['responses'][200]['content']['application/json'];
export type Program = paths['/api/v1/programs/{program_id}']['get']['responses'][200]['content']['application/json'];
export type ProgramCreate = paths['/api/v1/programs']['post']['requestBody']['content']['application/json'];
export type ProgramUpdate = paths['/api/v1/programs/{program_id}']['put']['requestBody']['content']['application/json'];
export type ExerciseList = paths['/api/v1/exercises']['get']['responses'][200]['content']['application/json'];
export type SubscriptionStatus = paths['/api/v1/subscriptions/status']['get']['responses'][200]['content']['application/json'];
