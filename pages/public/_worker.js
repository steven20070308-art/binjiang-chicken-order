// 對外網址 binjiang-chicken.pages.dev 的入口，原封不動轉給主程式 binjiang-chicken
export default { fetch: (request, env) => env.SHOP.fetch(request) };
