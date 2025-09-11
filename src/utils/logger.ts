import winston from 'winston';
import { config } from '../config/index.js';

const isDevelopment = config.server.environment === 'development';

// Create Winston logger
export const logger = winston.createLogger({
  level: isDevelopment ? 'debug' : 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json(),
    ...(isDevelopment ? [
      winston.format.colorize({ all: true }),
      winston.format.simple()
    ] : [])
  ),
  defaultMeta: {
    service: 'universal-webcrawler-mcp',
    version: '1.0.0'
  },
  transports: [
    // Console output
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.timestamp({ format: 'HH:mm:ss' }),
        winston.format.colorize(),
        winston.format.printf(({ level, message, timestamp, ...meta }) => {
          const metaStr = Object.keys(meta).length > 0 ? 
            `\n${JSON.stringify(meta, null, 2)}` : '';
          return `${timestamp} [${level}]: ${message}${metaStr}`;
        })
      )
    }),
    
    // File logging in production
    ...(isDevelopment ? [] : [
      new winston.transports.File({
        filename: 'logs/error.log',
        level: 'error',
        format: winston.format.combine(
          winston.format.timestamp(),
          winston.format.json()
        )
      }),
      new winston.transports.File({
        filename: 'logs/combined.log',
        format: winston.format.combine(
          winston.format.timestamp(),
          winston.format.json()
        )
      })
    ])
  ],
  
  // Handle uncaught exceptions
  exceptionHandlers: [
    new winston.transports.Console(),
    ...(isDevelopment ? [] : [
      new winston.transports.File({ filename: 'logs/exceptions.log' })
    ])
  ],
  
  // Handle unhandled promise rejections
  rejectionHandlers: [
    new winston.transports.Console(),
    ...(isDevelopment ? [] : [
      new winston.transports.File({ filename: 'logs/rejections.log' })
    ])
  ]
});

// Create logs directory if it doesn't exist (for production)
if (!isDevelopment) {
  import('fs').then(fs => {
    if (!fs.existsSync('logs')) {
      fs.mkdirSync('logs');
    }
  });
}

// Request logging middleware
export function createRequestLogger() {
  return winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ level, message, timestamp, req, res }) => {
      if (req && res) {
        const { method, url, ip, headers } = req as any;
        const { statusCode } = res as any;
        const userAgent = headers['user-agent'] || 'Unknown';
        
        return `${timestamp} [${level}]: ${method} ${url} - ${statusCode} - ${ip} - ${userAgent}`;
      }
      return `${timestamp} [${level}]: ${message}`;
    })
  );
}

// Export specific log levels for convenience
export const logLevels = {
  error: (message: string, meta?: any) => logger.error(message, meta),
  warn: (message: string, meta?: any) => logger.warn(message, meta),
  info: (message: string, meta?: any) => logger.info(message, meta),
  debug: (message: string, meta?: any) => logger.debug(message, meta),
  verbose: (message: string, meta?: any) => logger.verbose(message, meta)
};

export default logger;