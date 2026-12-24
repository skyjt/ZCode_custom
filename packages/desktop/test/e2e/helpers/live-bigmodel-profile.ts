// 保留上游 E2E 调用签名。AIbuddy 仅支持 API 接入，测试也不能从用户目录导入产品账号。
export async function importLiveBigModelCredentials(caseMarker: string): Promise<{
  imported: string[];
  refreshTokenPresent: boolean;
  teamSelection: {
    kind: "team-coding-plan";
    productId: string;
    organizationId: string;
    projectId: string;
  };
}> {
  throw new Error(`${caseMarker}: AIbuddy 仅支持 API 接入，已停用产品账号凭据导入。`);
}
