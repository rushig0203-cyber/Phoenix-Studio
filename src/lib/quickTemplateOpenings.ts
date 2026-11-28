import { AUTOMATIC_STOCK_REEL_MIN_SOURCES, automaticStockChoices, automaticStockCompanions } from "./automaticStockReel";
import { configuredStock, searchNaturalStockPage, trustedStockUrl, type NaturalStock } from "./naturalStock";
import type { QuickTemplateOpening } from "./quickTemplates";
import { readStockReuseBlocked } from "./sourceProcessing";
import { AUTOMATIC_STOCK_PROVIDERS } from "./stockProviders";

/** Read at most two catalog pages per card. Rendering starts only when the user chooses it. */
export async function quickTemplateOpenings<T extends { query: string }>(ideas: T[], signal: AbortSignal) {
  const configured = configuredStock();
  const providers = AUTOMATIC_STOCK_PROVIDERS.filter(provider => configured[provider]).slice(0, 2);
  const unavailable = await readStockReuseBlocked();
  const searches = await Promise.all(ideas.map(async idea => {
    const pool: NaturalStock[] = [];
    for (const provider of providers) {
      if (signal.aborted) break;
      try {
        const { videos } = await searchNaturalStockPage(provider, idea.query);
        if (signal.aborted) break;
        pool.push(...videos);
        const ready = automaticStockChoices(pool, idea.query, unavailable).slice(0, 8).flatMap((video): QuickTemplateOpening[] => {
          if (!video.image || automaticStockCompanions(video, pool, idea.query, undefined, unavailable).length < AUTOMATIC_STOCK_REEL_MIN_SOURCES - 1) return [];
          try { return [{ provider: video.provider, id: video.id, image: trustedStockUrl(video.image, video.provider) }]; }
          catch { return []; }
        });
        if (ready.length) return ready;
      } catch { /* Keep catalog failures scoped to this topic. */ }
    }
    return [];
  }));

  if (signal.aborted) return [];
  const shown = new Set<string>();
  return ideas.flatMap((idea, index) => {
    const selected = searches[index].find(source => !shown.has(`${source.provider}:${source.id}`));
    if (!selected) return [];
    shown.add(`${selected.provider}:${selected.id}`);
    return [{ ...idea, opening: selected }];
  });
}
