# PR #2 Guidelines - feat: MCP Server for Google Docs and Website Crawling

## 🎯 PR-Specific Principles

Based on deep analysis of this MCP server implementation, these guidelines prevent the critical security and architectural issues discovered:

- **Security Consistency**: All security validations must be applied consistently across all server transports (stdio and HTTP)
- **Code Deduplication**: Shared logic must be extracted into common modules to prevent security gaps and maintenance issues
- **Resource Lifecycle Management**: All spawned processes must have explicit timeouts and cleanup mechanisms
- **Defense in Depth**: Security validation must exist at both TypeScript and Python layers

## 🚫 PR-Specific Anti-Patterns

### ❌ **Inconsistent Security Validation Across Transports**

**Problem Found**: `src/http-server.ts` missing `validateFilePath` while `src/server.ts` has it
```typescript
// WRONG: http-server.ts (VULNERABLE TO PATH TRAVERSAL)
const { output_dir = DEFAULT_OUTPUT_DIR } = args;
const files = await fs.readdir(output_dir); // No validation!
```

**Security Impact**: Critical path traversal vulnerability (CVSS 9.1)

### ✅ **Consistent Security Validation**

```typescript
// CORRECT: Apply validation in ALL transport layers
const { output_dir = DEFAULT_OUTPUT_DIR } = args;

// MANDATORY: Validate all file paths
const pathValidation = validateFilePath(output_dir, '/tmp');
if (!pathValidation.isValid) {
  return { success: false, error: pathValidation.reason };
}

const files = await fs.readdir(output_dir);
```

### ❌ **Code Duplication Leading to Security Gaps**

**Problem Found**: 1,847 lines duplicated between `server.ts` and `http-server.ts`
```typescript
// WRONG: Duplicated runPythonCrawler function
// Security fixes in server.ts don't propagate to http-server.ts
async function runPythonCrawler(...) { /* duplicate logic */ }
```

### ✅ **Shared Security-Critical Logic**

```typescript
// CORRECT: Extract shared logic
// src/services/CrawlerService.ts
export class CrawlerService {
  async runPythonCrawler(url: string, options: CrawlerOptions) {
    // Single implementation with all security validations
  }
}

// Both server.ts and http-server.ts import and use
import { CrawlerService } from './services/CrawlerService.js';
```

### ❌ **Unmanaged Process Lifecycle**

**Problem Found**: No timeouts or cleanup for spawned Python processes
```typescript
// WRONG: Process can hang indefinitely
const python = spawn('python3', args);
python.on('close', resolve);
// No timeout, no cleanup, resource leak risk
```

### ✅ **Robust Process Management**

```typescript
// CORRECT: Implement timeout and cleanup
const python = spawn('python3', args);
let resolved = false;

const timeout = setTimeout(() => {
  if (!resolved) {
    python.kill('SIGKILL');
    resolve({ success: false, error: 'Process timeout' });
    resolved = true;
  }
}, 300000); // 5 minute timeout

python.on('close', (code) => {
  if (!resolved) {
    clearTimeout(timeout);
    resolve(/* result */);
    resolved = true;
  }
});
```

### ❌ **Single-Layer Security Validation**

**Problem Found**: Only TypeScript validates inputs, Python trusts all arguments
```python
# WRONG: Python scripts assume all inputs are safe
def save_content(self, content, output_dir):
    os.makedirs(output_dir, exist_ok=True)  # Path traversal risk!
```

### ✅ **Defense in Depth Validation**

```python
# CORRECT: Validate at Python layer too
import os
import tempfile

def save_content(self, content, output_dir):
    # Validate output_dir is within allowed base
    base_dir = '/tmp/web-crawler'
    resolved_dir = os.path.realpath(output_dir)
    base_real = os.path.realpath(base_dir)
    
    if not resolved_dir.startswith(base_real):
        raise ValueError(f"Invalid output directory: {output_dir}")
    
    os.makedirs(resolved_dir, exist_ok=True)
```

## 📋 Implementation Patterns for This PR

### **MCP Server Security Pattern**
- **ALWAYS** apply security validation consistently across all transport layers
- **NEVER** duplicate security-critical logic - extract to shared modules
- **ALWAYS** implement defense in depth (validate at multiple layers)

### **Subprocess Management Pattern**
- **ALWAYS** implement timeouts for spawned processes
- **ALWAYS** track and cleanup process resources
- **NEVER** assume subprocesses will terminate gracefully

### **TypeScript/Python Integration Pattern**
- **ALWAYS** validate inputs at both TypeScript and Python boundaries
- **NEVER** trust subprocess arguments without validation
- **ALWAYS** use structured logging for cross-language debugging

## 🔧 Specific Implementation Guidelines

### **Security Validation Checklist**
Before deploying any MCP server transport:
1. ✅ All user inputs validated with appropriate functions
2. ✅ File paths validated with `validateFilePath`
3. ✅ URLs validated with `validateUrlStrict`
4. ✅ Subprocess arguments sanitized and validated
5. ✅ Security validations consistent across all transports

### **Process Management Requirements**
For all subprocess operations:
1. ✅ Implement explicit timeout (recommend 5 minutes)
2. ✅ Track process lifecycle with cleanup handlers
3. ✅ Prevent double-resolution of promises
4. ✅ Log subprocess failures with context
5. ✅ Handle both normal exit and timeout scenarios

### **Code Organization Standards**
1. ✅ Extract shared logic to `src/services/` directory
2. ✅ Use dependency injection for testability
3. ✅ Maintain consistent error handling patterns
4. ✅ Apply same security standards to all transport layers

## 🔍 Testing Requirements

Based on critical issues found:

### **Security Tests (MANDATORY)**
```typescript
// Path traversal prevention test
it('should reject path traversal attempts', async () => {
  const result = await crawlerService.getCrawlResults('../../../../etc/passwd');
  expect(result.success).toBe(false);
  expect(result.error).toContain('Path outside allowed base');
});

// Process timeout test
it('should timeout hanging processes', async () => {
  const start = Date.now();
  const result = await crawlerService.runPythonCrawler('http://hang-forever.test');
  const elapsed = Date.now() - start;
  expect(elapsed).toBeLessThan(310000); // 5min + buffer
  expect(result.success).toBe(false);
});
```

### **Integration Tests (REQUIRED)**
- Test all transport layers with same security validations
- Verify process cleanup under various failure scenarios
- Validate cross-language error propagation

## 📊 Quality Gates

Before merging similar MCP implementations:

1. **Security Gate**: All paths validated, no code duplication of security logic
2. **Resource Gate**: All processes have timeouts and cleanup
3. **Consistency Gate**: Same validations across all transports
4. **Test Gate**: Security and process management tests passing

## 🔗 Reference Links

- **Commit**: `ef32fe7` - Security validation implementation
- **Files**: `src/validation/security.ts:31-78` - SSRF protection example
- **Pattern**: `src/server.ts:315-329` - Correct path validation implementation
- **Anti-Pattern**: `src/http-server.ts:getCrawlResults` - Missing validation (FIXED)

---

*Generated from comprehensive security analysis findings on PR #2*  
*Focus: Preventing path traversal, command injection, and resource management issues*