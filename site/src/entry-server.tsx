import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router";
import { SiteRoutes } from "./app/App";

export { headFor, pages, robots, sitemap } from "./app/seo";

export const render = (path: string) =>
  renderToString(<StaticRouter location={path}><SiteRoutes /></StaticRouter>);
