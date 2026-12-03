
# Contributing to GES Battery

Thank you for your interest in contributing to GES Battery.

## Getting Started

1. Fork the repository if you are an external contributor.
2. Clone the repository to your local environment.
3. Follow the installation instructions in README.md.
4. Create a dedicated branch for your changes.

## Branch Naming Convention

- `feature/` - New features
- `fix/` - Bug fixes
- `docs/` - Documentation updates
- `refactor/` - Code improvements
- `security/` - Security improvements
- `test/` - Test improvements
- `perf/` - Performance improvements

## Development Guidelines

- Follow the existing project architecture.
- Write clean, readable, and maintainable code.
- Follow PEP 8 conventions for Python.
- Follow existing TypeScript and frontend conventions.
- Use meaningful variable and function names.
- Avoid unnecessary dependencies.
- Maintain backward compatibility where possible.
- Document significant architectural changes.

## Database Guidelines

- Use migrations for database schema changes.
- Avoid unnecessary database queries.
- Consider query performance and indexing.
- Preserve data integrity.
- Review migration compatibility before deployment.

## Security Guidelines

- Never commit passwords, API keys, or access tokens.
- Store sensitive configuration in environment variables.
- Validate and sanitize user input.
- Follow secure authentication and authorization practices.
- Report vulnerabilities according to SECURITY.md.

## Commit Message Convention

Use clear and descriptive commit messages:

- `feat: add new simulation feature`
- `fix: resolve database query issue`
- `docs: update project documentation`
- `refactor: improve service architecture`
- `perf: optimize database queries`
- `test: add unit tests`
- `chore: update dependencies`

## Pull Request Guidelines

Before submitting a pull request:

- Ensure the application builds successfully.
- Run relevant tests.
- Update documentation when necessary.
- Describe the purpose of your changes.
- Include screenshots for significant UI changes.
- Reference related issues.
- Ensure no sensitive information is included.

## Code Review

Pull requests should be reviewed before merging.

Reviewers should consider:

- Code quality
- Security
- Performance
- Maintainability
- Test coverage
- Architectural consistency

Thank you for helping improve GES Battery.
