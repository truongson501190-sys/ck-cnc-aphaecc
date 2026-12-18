// src/components/DailyNews.tsx
import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Newspaper, Loader2, ExternalLink, Calendar } from 'lucide-react';

interface NewsItem {
  title: string;
  link: string;
  pubDate: string;
  thumbnail?: string | null;
}

export function DailyNews() {
  const [news, setNews] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Helper function to extract image from HTML using DOMParser (no regex)
  const extractImageFromHtml = (html: string): string | null => {
    if (!html) return null;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      const img = doc.querySelector('img');
      return img?.getAttribute('src') || null;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    const fetchNews = async () => {
      try {
        const rssUrl = 'https://vnexpress.net/rss/thoi-su.rss';
        const apiUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(rssUrl)}`;
        
        const response = await fetch(apiUrl);
        const data = await response.json();
        
        if (data.status === 'ok' && data.items) {
          const newsItems = data.items.slice(0, 10).map((item: any) => {
            // Extract thumbnail using DOMParser instead of regex
            const thumbnail = extractImageFromHtml(item.description) || 
                            extractImageFromHtml(item.content) || 
                            null;
            
            return {
              title: item.title,
              link: item.link,
              pubDate: item.pubDate,
              thumbnail: thumbnail,
            };
          });
          setNews(newsItems);
        } else {
          throw new Error('Không thể lấy tin tức');
        }
      } catch (err) {
        console.error('Lỗi:', err);
        setError('Không thể tải tin tức');
      } finally {
        setLoading(false);
      }
    };

    fetchNews();
  }, []);

  const formatDate = (dateString: string) => {
    try {
      const date = new Date(dateString);
      const now = new Date();
      const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays < 1) {
        return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      }
      if (diffDays === 1) return 'Hôm qua';
      return `${date.getDate()}/${date.getMonth() + 1}`;
    } catch {
      return '';
    }
  };

  return (
    <Card className="flex h-full min-h-0 w-full flex-col rounded-xl border-l-4 border-red-500 bg-white/40 shadow-sm backdrop-blur-sm dark:bg-gray-800/40">
      <CardHeader className="shrink-0 border-b bg-gradient-to-r from-red-50/40 to-orange-50/40 px-3 py-2">
        <CardTitle className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-sm font-bold text-red-700">
            <Newspaper className="w-4 h-4" />
            <span>🔥 Tin nóng / Tin tức</span>
          </div>
          <span className="shrink-0 rounded-full bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-600">
            Mới
          </span>
        </CardTitle>
      </CardHeader>
      
      <CardContent className="min-h-0 flex-1 overflow-y-auto px-3 py-2 custom-scrollbar">
        {loading && (
          <div className="flex justify-center py-8">
            <Loader2 className="animate-spin text-red-500 w-5 h-5" />
          </div>
        )}
        
        {!loading && error && (
          <div className="text-center text-slate-700 py-6 text-sm">
            {error}
          </div>
        )}
        
        {!loading && !error && (
          <div className="space-y-1">
            {news.map((item) => (
              <a
                key={item.link}
                href={item.link}
                target="_blank"
                rel="noopener noreferrer"
                className="group -mx-1 block rounded-lg border-b border-slate-100 p-1 pb-1.5 transition-all hover:bg-slate-50 last:border-0"
              >
                <div className="flex gap-2">
                  <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-100 bg-slate-100">
                    {item.thumbnail ? (
                      <img
                        src={item.thumbnail}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                    ) : (
                      <Newspaper className="h-4 w-4 text-red-400" />
                    )}
                  </div>
                  
                  <div className="flex-1 min-w-0">
                    <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-slate-900 transition-colors group-hover:text-red-700">
                      {item.title}
                    </h3>
                    <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500">
                      <Calendar className="h-3 w-3" />
                      <span>{formatDate(item.pubDate)}</span>
                      <ExternalLink className="ml-auto h-3 w-3 text-slate-400 opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                  </div>
                </div>
              </a>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}