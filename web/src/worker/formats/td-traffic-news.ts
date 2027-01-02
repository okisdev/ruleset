import type { LiveNotice } from 'atlas-pipeline/transport/live';
import { type Format, hongKongTime, titlesOf } from './format.ts';

const oldest = 86_400_000;
const most = 10;
const english = /\bMTR\b|Light Rail|East Rail Line|Airport Express (?:Line|train)|Hong Kong Tramways/i;
const chinese = /港鐵|港铁|輕鐵|轻铁|鐵路服務|鐵路綫|電車服務/;

/** News about all traffic, where only what names a railway or the trams counts. */
export const tdTrafficNews: Format = {
  seconds: 60,
  source: () => 'https://www.td.gov.hk/tc/special_news/trafficnews.xml',
  read(answer, _keys, now) {
    const xml = answer.text();
    if (!/<list(?:\s[^>]*)?>[\s\S]*<\/list>|<list[^>]*\/>/.test(xml)) throw new Error('Invalid traffic news');
    const notices = [...xml.matchAll(/<message>([\s\S]*?)<\/message>/g)].flatMap(([, message]): LiveNotice[] => {
      const field = (name: string) =>
        new RegExp(`<${name}>([^<]+)</${name}>`).exec(message)?.[1].replaceAll('&amp;', '&').trim() ?? '';
      const text = titlesOf(field('CONTENT_EN'), field('CONTENT_CN'));
      const published = hongKongTime(field('ANNOUNCEMENT_DATE'));
      if (!english.test(text?.en ?? '') && !chinese.test(text?.['zh-Hant'] ?? '')) return [];
      if (!Number.isFinite(published) || now - published > oldest || published > now + 60_000) return [];
      return [{ kind: 'service', text, published }];
    });
    return { updated: now, notices: notices.slice(0, most) };
  },
};
