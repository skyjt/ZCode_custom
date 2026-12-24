import {
  createLegacyCredentialCipher,
  type CredentialCipher,
} from "@aibuddy/shared/credential-security";
export type AIbuddyCredentialCipher = CredentialCipher;
export interface AIbuddyCredentialCipherOptions {
  env?: Record<string, string | undefined>;
}
/** 仅兼容旧格式；正式凭据仓库默认使用系统安全存储。 */
export function createAIbuddyCredentialCipher(options: AIbuddyCredentialCipherOptions = {}) {
  return createLegacyCredentialCipher(options.env);
}
export function isEncryptedAIbuddyCredentialValue(value: string): boolean {
  return value.startsWith("enc:");
}
