# Contributing to TPT Email Provider

First off, thank you for considering contributing to TPT Email Provider! It's people like you that make this project a great tool for the community.

## Code of Conduct

This project and everyone participating in it is governed by our commitment to:
- Be respectful and inclusive
- Welcome newcomers
- Focus on constructive feedback
- Prioritize user safety and privacy

## How Can I Contribute?

### Reporting Bugs

Before creating a bug report, please:
1. Check if the issue already exists
2. Use the latest version to verify the bug still exists
3. Collect information about the bug (logs, error messages)

**Bug Report Template:**
```markdown
**Description:**
Clear description of the bug

**Steps to Reproduce:**
1. Go to '...'
2. Click on '....'
3. Scroll down to '....'
4. See error

**Expected Behavior:**
What you expected to happen

**Actual Behavior:**
What actually happened

**Environment:**
- OS: [e.g., Windows 11]
- Node.js version: [e.g., 20.11.0]
- Version: [e.g., 1.0.0]

**Logs:**
Paste any relevant logs here
```

### Suggesting Enhancements

Enhancement suggestions are tracked as GitHub issues. Please:
1. Use a clear, descriptive title
2. Provide a detailed description
3. Explain why this enhancement would be useful
4. List any potential drawbacks

### Pull Requests

1. Fork the repository
2. Create a new branch from `main`
3. Make your changes
4. Add or update tests as needed
5. Update documentation as needed
6. Ensure all tests pass
7. Submit a pull request

## Development Setup

### Prerequisites

- Node.js 20+
- Git
- Windows 10/11 or Windows Server (for full testing)

### Setup

```bash
# Clone your fork
git clone https://github.com/YOUR_USERNAME/tpt-email-provider.git
cd tpt-email-provider

# Install dependencies
npm install

# Copy environment template
cp .env.example .env

# Run tests
npm test

# Start development server
npm run dev
```

### Project Structure

```
tpt-email-provider/
├── src/
│   ├── api/           # REST API (Express)
│   ├── config/        # Configuration
│   ├── database/      # Database models and migrations
│   ├── processors/    # Email processing workers
│   ├── queue/         # Queue management
│   ├── servers/       # SMTP and IMAP servers
│   ├── utils/         # Utilities (DNS, reputation, etc.)
│   └── windows/       # Windows-specific code
├── public/            # Web dashboard
├── tests/             # Test files
├── scripts/           # Installation scripts
└── docs/              # Documentation
```

## Coding Standards

### TypeScript

- Use TypeScript for all new code
- Enable strict mode
- Use explicit types where possible
- Avoid `any` type

### Code Style

We use ESLint and Prettier. Run before committing:

```bash
npm run lint
npm run lint:fix
```

### Commit Messages

Use conventional commits format:
```
<type>(<scope>): <subject>

<body>

<footer>
```

Types:
- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `style`: Code style changes (formatting)
- `refactor`: Code refactoring
- `test`: Test changes
- `chore`: Build process or auxiliary tool changes

Example:
```
feat(smtp): add STARTTLS support

Implement STARTTLS for SMTP submission port 587.
Includes certificate loading and TLS negotiation.

Closes #123
```

## Testing

### Running Tests

```bash
# Run all tests
npm test

# Run with coverage
npm test -- --coverage

# Run specific test file
npm test -- auth.test.ts

# Watch mode
npm run test:watch
```

### Writing Tests

- Place tests in `tests/` directory
- Name files with `.test.ts` suffix
- Use descriptive test names
- Test both success and error cases
- Mock external dependencies

Example:
```typescript
describe('SMTP Server', () => {
  it('should accept valid EHLO command', async () => {
    // Test implementation
  });

  it('should reject invalid commands', async () => {
    // Test implementation
  });
});
```

## Documentation

- Update README.md if adding new features
- Add JSDoc comments to public APIs
- Update API documentation for endpoint changes
- Include examples in documentation

## Security

If you discover a security vulnerability, please **DO NOT** open an issue. Email security@tptsolutions.co.nz instead.

Security considerations:
- Never commit secrets or credentials
- Validate all user inputs
- Use parameterized queries (prevent SQL injection)
- Implement proper authentication checks
- Log security events

## Performance

When contributing performance improvements:
- Include benchmarks showing improvement
- Test with realistic data volumes
- Consider impact on memory usage
- Document any trade-offs

## Areas Needing Help

We particularly welcome contributions in:

1. **Testing** - Expanding test coverage
2. **Documentation** - Improving guides and examples
3. **Security** - Security audits and hardening
4. **Performance** - Optimization for high volume
5. **Protocols** - Additional email protocol support
6. **Integrations** - Third-party service integrations

## Questions?

- Join our [Discord community](https://discord.gg/tptemail) (coming soon)
- Check existing [GitHub Discussions](https://github.com/tptsolutions/tpt-email-provider/discussions)
- Email: contributors@tptsolutions.co.nz

## License

By contributing, you agree that your contributions will be licensed under the MIT License.

---

Thank you for contributing! 🎉
