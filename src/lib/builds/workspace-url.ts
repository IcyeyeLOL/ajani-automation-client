import { BUILD_LINK_MAX_LENGTH, safeHttpsLink } from "@/lib/builds/conversation";

export function parseBuildWorkspaceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim();
  if (address.length > BUILD_LINK_MAX_LENGTH || !/^https:\/\/[^/?#]/i.test(address) || /[\\\s]/.test(address)) return null;
  return safeHttpsLink(address);
}
