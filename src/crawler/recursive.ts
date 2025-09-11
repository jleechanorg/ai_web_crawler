import { ContentExtractor } from './extractor.js';
import { URLValidator } from '../validation/security.js';
import { logger } from '../utils/logger.js';
import { CrawlResult } from '../tools/webcrawler.js';

export interface CrawlOptions {
  startUrl: string;
  maxDepth: number;
  maxPages: number;
  delay: number;
  domainOnly: boolean;
  includePatterns?: string[];
  excludePatterns?: string[];
}

export interface CrawlQueue {
  url: string;
  depth: number;
  referrer?: string;
}

export interface RecursiveCrawlResult {
  pages: CrawlResult[];
  summary: {
    startUrl: string;
    totalPages: number;
    successfulPages: number;
    failedPages: number;
    maxDepthReached: number;
    crawlTimeSeconds: number;
    domains: string[];
  };
}

export class RecursiveCrawler {
  private contentExtractor: ContentExtractor;
  private urlValidator: URLValidator;
  private visitedUrls: Set<string>;
  private queue: CrawlQueue[];

  constructor() {
    this.contentExtractor = new ContentExtractor();
    this.urlValidator = new URLValidator();
    this.visitedUrls = new Set();
    this.queue = [];
  }

  async crawl(options: CrawlOptions): Promise<RecursiveCrawlResult> {
    const startTime = Date.now();
    const results: CrawlResult[] = [];
    const domains = new Set<string>();
    let maxDepthReached = 0;

    // Reset state
    this.visitedUrls.clear();
    this.queue = [];

    // Add starting URL to queue
    this.queue.push({
      url: options.startUrl,
      depth: 0
    });

    logger.info('Starting recursive crawl', {
      startUrl: options.startUrl,
      maxDepth: options.maxDepth,
      maxPages: options.maxPages,
      domainOnly: options.domainOnly
    });

    let pagesProcessed = 0;

    while (this.queue.length > 0 && pagesProcessed < options.maxPages) {
      const currentItem = this.queue.shift()!;
      const { url, depth, referrer } = currentItem;

      // Skip if already visited
      if (this.visitedUrls.has(url)) {
        logger.debug('Skipping already visited URL', { url });
        continue;
      }

      // Skip if depth exceeded
      if (depth > options.maxDepth) {
        logger.debug('Skipping URL - max depth exceeded', { url, depth, maxDepth: options.maxDepth });
        continue;
      }

      // Validate URL
      const validation = await this.urlValidator.validate(url);
      if (!validation.isValid) {
        logger.warn('Skipping invalid URL', { url, reason: validation.reason });
        results.push({
          success: false,
          url,
          content: '',
          metadata: {
            contentType: 'error',
            wordCount: 0,
            crawlTime: 0
          },
          error: validation.reason
        });
        continue;
      }

      const normalizedUrl = validation.normalizedUrl!;
      
      // Domain filtering
      if (options.domainOnly && depth > 0) {
        if (!this.urlValidator.isSameDomain(normalizedUrl, options.startUrl)) {
          logger.debug('Skipping external domain URL', { url: normalizedUrl });
          continue;
        }
      }

      // Pattern filtering
      if (!this.matchesPatterns(normalizedUrl, options.includePatterns, options.excludePatterns)) {
        logger.debug('Skipping URL - pattern mismatch', { url: normalizedUrl });
        continue;
      }

      // Mark as visited
      this.visitedUrls.add(normalizedUrl);
      maxDepthReached = Math.max(maxDepthReached, depth);

      // Add domain to set
      const domain = this.urlValidator.extractDomain(normalizedUrl);
      if (domain) domains.add(domain);

      logger.info(`Crawling page ${pagesProcessed + 1}/${options.maxPages}`, {
        url: normalizedUrl,
        depth,
        queueSize: this.queue.length
      });

      // Extract content
      try {
        const result = await this.contentExtractor.extract(normalizedUrl);
        results.push(result);

        // Add discovered links to queue if successful and not at max depth
        if (result.success && depth < options.maxDepth && result.metadata.links) {
          const newLinks = result.metadata.links
            .filter(link => !this.visitedUrls.has(link))
            .map(link => ({
              url: link,
              depth: depth + 1,
              referrer: normalizedUrl
            }));

          this.queue.push(...newLinks);

          logger.debug(`Added ${newLinks.length} new links to queue`, {
            currentUrl: normalizedUrl,
            queueSize: this.queue.length,
            newLinksCount: newLinks.length
          });
        }

        pagesProcessed++;

        // Delay between requests to be respectful
        if (options.delay > 0 && pagesProcessed < options.maxPages && this.queue.length > 0) {
          await this.sleep(options.delay);
        }

      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error('Failed to crawl page', {
          url: normalizedUrl,
          depth,
          error: errorMessage
        });

        results.push({
          success: false,
          url: normalizedUrl,
          content: '',
          metadata: {
            contentType: 'error',
            wordCount: 0,
            crawlTime: 0
          },
          error: errorMessage
        });

        pagesProcessed++;
      }
    }

    const crawlTimeSeconds = (Date.now() - startTime) / 1000;
    const successfulPages = results.filter(r => r.success).length;

    logger.info('Recursive crawl completed', {
      startUrl: options.startUrl,
      totalPages: results.length,
      successfulPages,
      failedPages: results.length - successfulPages,
      maxDepthReached,
      crawlTimeSeconds: crawlTimeSeconds.toFixed(1),
      uniqueDomains: domains.size
    });

    return {
      pages: results,
      summary: {
        startUrl: options.startUrl,
        totalPages: results.length,
        successfulPages,
        failedPages: results.length - successfulPages,
        maxDepthReached,
        crawlTimeSeconds,
        domains: Array.from(domains)
      }
    };
  }

  private matchesPatterns(
    url: string,
    includePatterns?: string[],
    excludePatterns?: string[]
  ): boolean {
    // Check exclude patterns first
    if (excludePatterns && excludePatterns.length > 0) {
      const excluded = excludePatterns.some(pattern => {
        try {
          const regex = new RegExp(pattern, 'i');
          return regex.test(url);
        } catch (error) {
          logger.warn('Invalid exclude pattern', { pattern, error: error instanceof Error ? error.message : String(error) });
          return false;
        }
      });
      
      if (excluded) {
        return false;
      }
    }

    // Check include patterns
    if (includePatterns && includePatterns.length > 0) {
      const included = includePatterns.some(pattern => {
        try {
          const regex = new RegExp(pattern, 'i');
          return regex.test(url);
        } catch (error) {
          logger.warn('Invalid include pattern', { pattern, error: error instanceof Error ? error.message : String(error) });
          return false;
        }
      });
      
      return included;
    }

    // No patterns specified, allow by default
    return true;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Get current crawl progress
   */
  getProgress(): {
    visited: number;
    queued: number;
    totalDiscovered: number;
  } {
    return {
      visited: this.visitedUrls.size,
      queued: this.queue.length,
      totalDiscovered: this.visitedUrls.size + this.queue.length
    };
  }

  /**
   * Cancel current crawl
   */
  cancel(): void {
    this.queue.length = 0;
    logger.info('Crawl cancelled', {
      visitedPages: this.visitedUrls.size
    });
  }
}