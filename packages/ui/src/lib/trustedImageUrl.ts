/** 离线商店不能让旧目录的图标和横幅发起公网请求。内嵌位图不加载外部资源。 */
export function isTrustedImageUrl(url: string | undefined): url is string {
  return (
    typeof url === "string" &&
    /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/]+=*$/i.test(url)
  );
}
