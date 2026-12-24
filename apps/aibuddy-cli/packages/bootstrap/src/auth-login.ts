export { AIbuddyCliLoginError } from "./auth-login-contract.js";
export type {
  CodingPlanProviderId,
  LoginAIbuddyCliOptions,
  LoginAIbuddyCliResult,
  LoginBigmodelCodingPlanOptions,
  LoginBigmodelCodingPlanResult,
  ConfigureCodingPlanApiKeyOptions,
  ConfigureCodingPlanApiKeyResult,
  LogoutAIbuddyCliOptions,
  LogoutAIbuddyCliResult,
} from "./auth-login-contract.js";
import {
  AIbuddyCliLoginError,
  type LoginAIbuddyCliOptions,
  type LoginAIbuddyCliResult,
  type LoginBigmodelCodingPlanOptions,
  type LoginBigmodelCodingPlanResult,
  type ConfigureCodingPlanApiKeyOptions,
  type ConfigureCodingPlanApiKeyResult,
  type LogoutAIbuddyCliOptions,
  type LogoutAIbuddyCliResult,
} from "./auth-login-contract.js";
import {
  createSharedAIbuddyCredentialStore,
  type SharedAIbuddyCredentialStore,
} from "@aibuddy/adapters/auth";
import type { EnvRecord } from "@aibuddy/adapters/model";

function productLoginDisabled(): AIbuddyCliLoginError {
  return new AIbuddyCliLoginError(
    "auth_failed",
    "Product login has been removed. Configure an API provider in AIbuddy Settings or Personal Provider Config.",
  );
}

export async function hasConfiguredStandaloneCodingPlan(
  _options: { credentialStore?: SharedAIbuddyCredentialStore; env?: EnvRecord } = {},
): Promise<boolean> {
  return false;
}
export async function loginAIbuddyCli(
  _options: LoginAIbuddyCliOptions = {},
): Promise<LoginAIbuddyCliResult> {
  throw productLoginDisabled();
}
export async function loginBigmodelCodingPlan(
  _options: LoginBigmodelCodingPlanOptions = {},
): Promise<LoginBigmodelCodingPlanResult> {
  throw productLoginDisabled();
}
export async function configureCodingPlanApiKey(
  _options: ConfigureCodingPlanApiKeyOptions,
): Promise<ConfigureCodingPlanApiKeyResult> {
  throw productLoginDisabled();
}
export async function logoutAIbuddyCli(
  options: LogoutAIbuddyCliOptions = {},
): Promise<LogoutAIbuddyCliResult> {
  return {
    credentialsPath: (
      options.credentialStore ?? createSharedAIbuddyCredentialStore({ env: options.env })
    ).filePath,
  };
}
