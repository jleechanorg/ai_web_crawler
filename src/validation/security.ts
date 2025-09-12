import { promises as dns } from 'dns';
import { isIP } from 'net';

export interface ValidationResult {
  isValid: boolean;
  reason?: string;
}

// SSRF Protection - Block private/internal IP ranges
const BLOCKED_IP_RANGES = [
  /^127\./, // 127.0.0.0/8 - Loopback
  /^10\./, // 10.0.0.0/8 - Private
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./, // 172.16.0.0/12 - Private
  /^192\.168\./, // 192.168.0.0/16 - Private
  /^169\.254\./, // 169.254.0.0/16 - Link-local
  /^fe80:/, // fe80::/10 - Link-local IPv6
  /^::1$/, // ::1 - IPv6 loopback
  /^fc[0-9a-f][0-9a-f]:/, // fc00::/7 - Unique local IPv6
  /^fd[0-9a-f][0-9a-f]:/, // fd00::/8 - Unique local IPv6
];

const ALLOWED_PROTOCOLS = ['http:', 'https:'];

const BLOCKED_DOMAINS = [
  'localhost',
  '0.0.0.0',
  'metadata.google.internal', // GCP metadata (single entry - no duplicate)
  '169.254.169.254', // AWS metadata
  'instance-data.ec2.internal', // AWS instance metadata
  'metadata.azure.com', // Azure metadata
  'metadata', // Generic metadata hostname
];

const BLOCKED_PORTS = [
  22,   // SSH
  23,   // Telnet  
  25,   // SMTP
  53,   // DNS
  135,  // RPC
  139,  // NetBIOS
  445,  // SMB
  1433, // SQL Server
  1521, // Oracle
  3306, // MySQL
  3389, // RDP
  5432, // PostgreSQL
  6379, // Redis
  27017, // MongoDB
];

function isAllowedPort(portStr: string): boolean {
  const port = parseInt(portStr, 10);
  if (isNaN(port) || port < 1 || port > 65535) return false;
  return !BLOCKED_PORTS.includes(port);
}

/**
 * Fast synchronous URL validation - checks basic format and obvious blocked patterns
 */
export function validateUrl(url: string): ValidationResult {
  try {
    const parsedUrl = new URL(url);

    // Check protocol
    if (!ALLOWED_PROTOCOLS.includes(parsedUrl.protocol)) {
      return {
        isValid: false,
        reason: `Protocol ${parsedUrl.protocol} not allowed. Only HTTP and HTTPS are supported.`
      };
    }

    // Check for blocked domains
    const hostname = parsedUrl.hostname.toLowerCase();
    if (BLOCKED_DOMAINS.includes(hostname)) {
      return {
        isValid: false,
        reason: `Domain ${hostname} is blocked for security reasons.`
      };
    }

    // Check for private IP ranges (literal IPs)
    for (const range of BLOCKED_IP_RANGES) {
      if (range.test(hostname)) {
        return {
          isValid: false,
          reason: `IP address ${hostname} is in a blocked private range.`
        };
      }
    }

    // Additional security checks
    if (parsedUrl.port && !isAllowedPort(parsedUrl.port)) {
      return {
        isValid: false,
        reason: `Port ${parsedUrl.port} is not allowed.`
      };
    }

    return { isValid: true };

  } catch (error) {
    return {
      isValid: false,
      reason: `Invalid URL format: ${error instanceof Error ? error.message : String(error)}`
    };
  }
}

/**
 * Comprehensive async URL validation with DNS resolution checks
 * This prevents SSRF attacks via DNS resolution to private IPs
 */
export async function validateUrlStrict(url: string): Promise<ValidationResult> {
  try {
    // First run basic validation
    const basicCheck = validateUrl(url);
    if (!basicCheck.isValid) {
      return basicCheck;
    }

    const parsedUrl = new URL(url);
    const hostname = parsedUrl.hostname;

    // Skip DNS resolution for literal IP addresses (already checked above)
    const ipVersion = isIP(hostname);
    if (ipVersion !== 0) {
      return { isValid: true }; // Already validated by basic check
    }

    // Resolve hostname to IP addresses
    try {
      const addresses = await dns.lookup(hostname, { all: true });
      
      for (const { address } of addresses) {
        // Check each resolved IP against blocked ranges
        for (const range of BLOCKED_IP_RANGES) {
          if (range.test(address)) {
            return {
              isValid: false,
              reason: `Domain ${hostname} resolves to blocked IP address: ${address}`
            };
          }
        }

        // Additional checks for specific dangerous addresses
        if (address === '127.0.0.1' || address === '::1') {
          return {
            isValid: false,
            reason: `Domain ${hostname} resolves to loopback address: ${address}`
          };
        }
      }
    } catch (dnsError) {
      return {
        isValid: false,
        reason: `DNS resolution failed for ${hostname}: ${dnsError instanceof Error ? dnsError.message : String(dnsError)}`
      };
    }

    return { isValid: true };

  } catch (error) {
    return {
      isValid: false,
      reason: `URL validation failed: ${error instanceof Error ? error.message : String(error)}`
    };
  }
}

/**
 * Validate regex patterns to prevent ReDoS attacks
 */
export function validateRegexPattern(pattern: string): ValidationResult {
  const MAX_PATTERN_LENGTH = 200;
  
  if (typeof pattern !== 'string') {
    return { isValid: false, reason: 'Pattern must be a string' };
  }
  
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return { isValid: false, reason: `Pattern too long (max ${MAX_PATTERN_LENGTH} characters)` };
  }
  
  // Check for dangerous regex patterns that can cause ReDoS
  const dangerousPatterns = [
    /(\+\*|\*\+)/, // Nested quantifiers
    /(\*\*|\+\+)/, // Repeated quantifiers
    /\(\?\=.*\(\?\=/, // Nested lookaheads
    /\(\?\!.*\(\?\!/, // Nested negative lookaheads
    /\(\?\<\=.*\(\?\<\=/, // Nested lookbehinds
  ];
  
  for (const dangerousPattern of dangerousPatterns) {
    if (dangerousPattern.test(pattern)) {
      return { isValid: false, reason: 'Pattern contains potentially dangerous regex constructs' };
    }
  }
  
  try {
    new RegExp(pattern);
    return { isValid: true };
  } catch (error) {
    return { 
      isValid: false, 
      reason: `Invalid regex pattern: ${error instanceof Error ? error.message : String(error)}` 
    };
  }
}

/**
 * Sanitize and validate file paths to prevent path traversal
 */
export function validateFilePath(filePath: string, allowedBase: string): ValidationResult {
  try {
    const path = require('path');
    const resolvedBase = path.resolve(allowedBase);
    const resolvedPath = path.resolve(filePath);
    
    if (!resolvedPath.startsWith(resolvedBase)) {
      return { 
        isValid: false, 
        reason: `Path '${filePath}' is outside allowed base directory` 
      };
    }
    
    // Check for dangerous path components
    const dangerousComponents = ['..', '.', 'node_modules', '.git'];
    const pathComponents = filePath.split(/[/\\]/);
    
    for (const component of pathComponents) {
      if (dangerousComponents.includes(component)) {
        return { 
          isValid: false, 
          reason: `Path contains dangerous component: ${component}` 
        };
      }
    }
    
    return { isValid: true };
    
  } catch (error) {
    return {
      isValid: false,
      reason: `Path validation failed: ${error instanceof Error ? error.message : String(error)}`
    };
  }
}