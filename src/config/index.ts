import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

export const config = {
  server: {
    port: parseInt(process.env.PORT || '3001'),
    host: process.env.HOST || '0.0.0.0',
    environment: process.env.NODE_ENV || 'development',
    corsOrigins: process.env.CORS_ORIGINS?.split(',') || ['*']
  },
  
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    keyPrefix: 'webcrawler:',
    defaultTTL: parseInt(process.env.REDIS_TTL || '3600') // 1 hour
  },
  
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL
  },
  
  crawler: {
    userAgent: 'Universal WebCrawler MCP/1.0 (https://github.com/webcrawler-mcp)',
    requestTimeout: parseInt(process.env.CRAWLER_TIMEOUT || '30000'), // 30 seconds
    maxRetries: parseInt(process.env.CRAWLER_MAX_RETRIES || '3'),
    retryDelay: parseInt(process.env.CRAWLER_RETRY_DELAY || '1000'), // 1 second
    maxDepth: parseInt(process.env.CRAWLER_MAX_DEPTH || '10'),
    maxPages: parseInt(process.env.CRAWLER_MAX_PAGES || '500'),
    defaultDelay: parseInt(process.env.CRAWLER_DELAY || '1000'), // 1 second between requests
    rateLimitPerDomain: parseInt(process.env.RATE_LIMIT_DOMAIN || '60'), // requests per minute
    rateLimitPerUser: parseInt(process.env.RATE_LIMIT_USER || '300') // requests per minute
  },
  
  mcp: {
    version: '1.0.0',
    name: 'universal-webcrawler-mcp',
    description: 'Universal Web Crawler MCP Server - Convert any webpage to markdown'
  }
};

// Validate required configuration
const requiredEnvVars: string[] = [];
const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);

if (missingVars.length > 0) {
  console.warn(`Warning: Missing optional environment variables: ${missingVars.join(', ')}`);
  console.warn('The server will use default values. For production, set these variables.');
}

export default config;