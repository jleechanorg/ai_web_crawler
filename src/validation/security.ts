import { URL } from 'url';
import { logger } from '../utils/logger.js';

export interface ValidationResult {
  isValid: boolean;
  reason?: string;
  normalizedUrl?: string;
}

export class URLValidator {
  private readonly BLOCKED_DOMAINS = new Set([
    'localhost',
    '127.0.0.1',
    '0.0.0.0'
  ]);

  private readonly BLOCKED_IP_RANGES = [
    /^127\./,           // Loopback
    /^192\.168\./,      // Private Class C
    /^10\./,            // Private Class A
    /^172\.(1[6-9]|2\d|3[01])\./,  // Private Class B
    /^169\.254\./,      // Link-local
    /^::1$/,            // IPv6 loopback
    /^fe80:/,           // IPv6 link-local
    /^fc00:/,           // IPv6 unique local
  ];

  private readonly ALLOWED_SCHEMES = new Set(['http:', 'https:']);

  private readonly BLOCKED_PORTS = new Set([
    22,    // SSH
    23,    // Telnet
    25,    // SMTP
    53,    // DNS
    110,   // POP3
    143,   // IMAP
    993,   // IMAPS
    995,   // POP3S
    1433,  // SQL Server
    3306,  // MySQL
    5432,  // PostgreSQL
    6379,  // Redis
    27017, // MongoDB
  ]);

  async validate(inputUrl: string): Promise<ValidationResult> {
    try {
      // Basic format validation
      if (!inputUrl || typeof inputUrl !== 'string') {
        return {
          isValid: false,
          reason: 'URL must be a non-empty string'
        };
      }

      // Normalize and parse URL
      let normalizedUrl = inputUrl.trim();
      
      // Add protocol if missing
      if (!normalizedUrl.startsWith('http://') && !normalizedUrl.startsWith('https://')) {
        normalizedUrl = 'https://' + normalizedUrl;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(normalizedUrl);
      } catch (error) {
        return {
          isValid: false,
          reason: 'Invalid URL format'
        };
      }

      // Check protocol
      if (!this.ALLOWED_SCHEMES.has(parsedUrl.protocol)) {
        return {
          isValid: false,
          reason: `Protocol '${parsedUrl.protocol}' not allowed. Only HTTP and HTTPS are supported.`
        };
      }

      // Check for blocked domains
      const hostname = parsedUrl.hostname.toLowerCase();
      if (this.BLOCKED_DOMAINS.has(hostname)) {
        return {
          isValid: false,
          reason: `Domain '${hostname}' is blocked for security reasons`
        };
      }

      // Check for private IP addresses
      if (this.isPrivateIP(hostname)) {
        return {
          isValid: false,
          reason: 'Private IP addresses are not allowed'
        };
      }

      // Check port if specified
      if (parsedUrl.port) {
        const port = parseInt(parsedUrl.port);
        if (this.BLOCKED_PORTS.has(port)) {
          return {
            isValid: false,
            reason: `Port ${port} is blocked for security reasons`
          };
        }
      }

      // Additional checks for suspicious patterns
      if (this.hasSuspiciousPatterns(normalizedUrl)) {
        return {
          isValid: false,
          reason: 'URL contains suspicious patterns'
        };
      }

      logger.debug('URL validation passed', { 
        originalUrl: inputUrl, 
        normalizedUrl 
      });

      return {
        isValid: true,
        normalizedUrl
      };

    } catch (error) {
      logger.error('URL validation error', {
        url: inputUrl,
        error: error instanceof Error ? error.message : String(error)
      });

      return {
        isValid: false,
        reason: 'URL validation failed due to internal error'
      };
    }
  }

  private isPrivateIP(hostname: string): boolean {
    // Check if it's an IPv4 address
    const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
    if (ipv4Regex.test(hostname)) {
      return this.BLOCKED_IP_RANGES.some(range => range.test(hostname));
    }

    // Check if it's an IPv6 address
    if (hostname.includes(':')) {
      return this.BLOCKED_IP_RANGES.some(range => range.test(hostname));
    }

    // Check for localhost variations
    const localhostVariations = [
      'localhost',
      'localhost.localdomain',
      'ip6-localhost',
      'ip6-loopback'
    ];

    return localhostVariations.includes(hostname.toLowerCase());
  }

  private hasSuspiciousPatterns(url: string): boolean {
    const suspiciousPatterns = [
      /file:\/\//i,                    // File protocol
      /ftp:\/\//i,                     // FTP protocol  
      /javascript:/i,                  // JavaScript protocol
      /data:/i,                        // Data URLs
      /vbscript:/i,                    // VBScript protocol
      /@/,                            // @ symbol (potential credential injection)
      /\.\.\/|\.\.\\|%2e%2e%2f|%2e%2e%5c/i, // Path traversal
      /\\x[0-9a-f]{2}/i,              // Hex encoding
      /%[0-9a-f]{2}/i,                // URL encoding of suspicious chars
    ];

    return suspiciousPatterns.some(pattern => pattern.test(url));
  }

  /**
   * Validate multiple URLs and return results for each
   */
  async validateBatch(urls: string[]): Promise<ValidationResult[]> {
    const results = await Promise.all(
      urls.map(url => this.validate(url))
    );
    
    const validCount = results.filter(r => r.isValid).length;
    logger.debug('Batch URL validation completed', {
      total: urls.length,
      valid: validCount,
      invalid: urls.length - validCount
    });

    return results;
  }

  /**
   * Check if a URL is from the same domain as the base URL
   */
  isSameDomain(url: string, baseUrl: string): boolean {
    try {
      const parsedUrl = new URL(url);
      const parsedBaseUrl = new URL(baseUrl);
      
      return parsedUrl.hostname === parsedBaseUrl.hostname;
    } catch {
      return false;
    }
  }

  /**
   * Extract domain from URL
   */
  extractDomain(url: string): string | null {
    try {
      const parsedUrl = new URL(url);
      return parsedUrl.hostname;
    } catch {
      return null;
    }
  }
}