/**
 * TPT Email Provider - Main Application
 */

// Page components
const pages = {
  // Auth pages
  login() {
    if (auth.checkAuth()) {
      router.navigate('/dashboard');
      return null;
    }

    const container = createElement('div', { class: 'auth-layout' }, [
      createElement('div', { class: 'auth-container' }, [
        createElement('div', { class: 'auth-card' }, [
          createElement('div', { class: 'auth-logo' }, [
            createElement('h1', { text: 'TPT Email Provider' }),
            createElement('p', { text: 'Sign in to your account' }),
          ]),
          createElement('form', {
            class: 'auth-form',
            onsubmit: async (e) => {
              e.preventDefault();
              const email = e.target.email.value;
              const password = e.target.password.value;
              
              const result = await auth.login(email, password);
              if (result.success) {
                toast.success('Welcome back!');
                router.navigate('/dashboard');
              } else {
                toast.error(result.error);
              }
            },
          }, [
            createElement('div', { class: 'form-group' }, [
              createElement('label', { class: 'form-label', text: 'Email' }),
              createElement('input', {
                type: 'email',
                name: 'email',
                class: 'form-input',
                placeholder: 'you@example.com',
                required: true,
              }),
            ]),
            createElement('div', { class: 'form-group' }, [
              createElement('label', { class: 'form-label', text: 'Password' }),
              createElement('input', {
                type: 'password',
                name: 'password',
                class: 'form-input',
                placeholder: '••••••••',
                required: true,
              }),
            ]),
            createElement('button', {
              type: 'submit',
              class: 'btn btn-primary btn-lg',
              style: 'width: 100%; margin-top: 1rem;',
              text: 'Sign In',
            }),
          ]),
          createElement('div', { class: 'auth-footer' }, [
            createElement('p', { html: 'Don\'t have an account? <a href="/register">Sign up</a>' }),
          ]),
        ]),
      ]),
    ]);

    return container;
  },

  register() {
    if (auth.checkAuth()) {
      router.navigate('/dashboard');
      return null;
    }

    const container = createElement('div', { class: 'auth-layout' }, [
      createElement('div', { class: 'auth-container' }, [
        createElement('div', { class: 'auth-card' }, [
          createElement('div', { class: 'auth-logo' }, [
            createElement('h1', { text: 'TPT Email Provider' }),
            createElement('p', { text: 'Create your account' }),
          ]),
          createElement('form', {
            class: 'auth-form',
            onsubmit: async (e) => {
              e.preventDefault();
              const name = e.target.name.value;
              const email = e.target.email.value;
              const password = e.target.password.value;
              
              const result = await auth.register(email, password, name);
              if (result.success) {
                toast.success('Account created!');
                router.navigate('/dashboard');
              } else {
                toast.error(result.error);
              }
            },
          }, [
            createElement('div', { class: 'form-group' }, [
              createElement('label', { class: 'form-label', text: 'Name' }),
              createElement('input', {
                type: 'text',
                name: 'name',
                class: 'form-input',
                placeholder: 'John Doe',
                required: true,
              }),
            ]),
            createElement('div', { class: 'form-group' }, [
              createElement('label', { class: 'form-label', text: 'Email' }),
              createElement('input', {
                type: 'email',
                name: 'email',
                class: 'form-input',
                placeholder: 'you@example.com',
                required: true,
              }),
            ]),
            createElement('div', { class: 'form-group' }, [
              createElement('label', { class: 'form-label', text: 'Password' }),
              createElement('input', {
                type: 'password',
                name: 'password',
                class: 'form-input',
                placeholder: '••••••••',
                required: true,
                minlength: 8,
              }),
            ]),
            createElement('button', {
              type: 'submit',
              class: 'btn btn-primary btn-lg',
              style: 'width: 100%; margin-top: 1rem;',
              text: 'Create Account',
            }),
          ]),
          createElement('div', { class: 'auth-footer' }, [
            createElement('p', { html: 'Already have an account? <a href="/login">Sign in</a>' }),
          ]),
        ]),
      ]),
    ]);

    return container;
  },

  // Dashboard layout wrapper
  dashboardLayout(content) {
    const user = auth.getUser();
    
    return createElement('div', { class: 'dashboard-layout' }, [
      // Sidebar
      createElement('aside', { class: 'sidebar' }, [
        createElement('div', { class: 'sidebar-header' }, [
          createElement('div', { class: 'sidebar-logo' }, [
            createElement('span', { html: '✉️' }),
            createElement('span', { text: 'TPT Email' }),
          ]),
          createElement('button', {
            class: 'sidebar-toggle',
            html: '☰',
            onclick: () => {
              document.querySelector('.sidebar').classList.toggle('open');
              document.querySelector('.mobile-overlay')?.classList.toggle('active');
            },
          }),
        ]),
        createElement('nav', { class: 'sidebar-nav' }, [
          createElement('div', { class: 'nav-section' }, [
            createElement('ul', { class: 'nav-list' }, [
              createElement('li', { class: 'nav-item' }, [
                createElement('a', {
                  class: 'nav-link',
                  href: '/dashboard',
                  onclick: (e) => { e.preventDefault(); router.navigate('/dashboard'); },
                }, [
                  createElement('span', { class: 'nav-icon', html: '📊' }),
                  createElement('span', { text: 'Dashboard' }),
                ]),
              ]),
              createElement('li', { class: 'nav-item' }, [
                createElement('a', {
                  class: 'nav-link',
                  href: '/compose',
                  onclick: (e) => { e.preventDefault(); router.navigate('/compose'); },
                }, [
                  createElement('span', { class: 'nav-icon', html: '✏️' }),
                  createElement('span', { text: 'Compose' }),
                ]),
              ]),
              createElement('li', { class: 'nav-item' }, [
                createElement('a', {
                  class: 'nav-link',
                  href: '/sent',
                  onclick: (e) => { e.preventDefault(); router.navigate('/sent'); },
                }, [
                  createElement('span', { class: 'nav-icon', html: '📤' }),
                  createElement('span', { text: 'Sent' }),
                ]),
              ]),
            ]),
          ]),
          createElement('div', { class: 'nav-section' }, [
            createElement('div', { class: 'nav-section-title', text: 'Settings' }),
            createElement('ul', { class: 'nav-list' }, [
              createElement('li', { class: 'nav-item' }, [
                createElement('a', {
                  class: 'nav-link',
                  href: '/domains',
                  onclick: (e) => { e.preventDefault(); router.navigate('/domains'); },
                }, [
                  createElement('span', { class: 'nav-icon', html: '🌐' }),
                  createElement('span', { text: 'Domains' }),
                ]),
              ]),
              createElement('li', { class: 'nav-item' }, [
                createElement('a', {
                  class: 'nav-link',
                  href: '/apikeys',
                  onclick: (e) => { e.preventDefault(); router.navigate('/apikeys'); },
                }, [
                  createElement('span', { class: 'nav-icon', html: '🔑' }),
                  createElement('span', { text: 'API Keys' }),
                ]),
              ]),
            ]),
          ]),
        ]),
        createElement('div', { class: 'sidebar-footer' }, [
          createElement('div', { class: 'user-menu' }, [
            createElement('div', { class: 'user-avatar', text: user?.name?.[0]?.toUpperCase() || '?' }),
            createElement('div', { class: 'user-info' }, [
              createElement('div', { class: 'user-name', text: user?.name || 'User' }),
              createElement('div', { class: 'user-email', text: user?.email || '' }),
            ]),
          ]),
        ]),
      ]),
      // Main content
      createElement('main', { class: 'main-content' }, [
        createElement('header', { class: 'main-header' }, [
          createElement('div', { class: 'header-left' }, [
            createElement('h1', { class: 'header-title', text: 'Dashboard' }),
          ]),
          createElement('div', { class: 'header-right' }, [
            createElement('button', {
              class: 'header-btn theme-toggle',
              html: theme.get() === 'dark' ? '☀️' : '🌙',
              onclick: () => {
                const newTheme = theme.toggle();
                event.target.innerHTML = newTheme === 'dark' ? '☀️' : '🌙';
              },
            }),
            createElement('button', {
              class: 'header-btn',
              html: '🚪',
              onclick: () => {
                auth.logout();
                router.navigate('/login');
                toast.info('Logged out successfully');
              },
            }),
          ]),
        ]),
        createElement('div', { class: 'page-content' }, [content]),
      ]),
    ]);
  },

  // Dashboard page
  async dashboard() {
    if (!auth.requireAuth()) return null;

    const container = createElement('div', { class: 'dashboard-stats' });
    
    // Load stats
    spinner.show(container);
    
    try {
      const stats = await api.stats.dashboard();
      spinner.hide(container);
      
      if (stats.success) {
        const { emails, storage, activity } = stats.data;
        
        const statsGrid = createElement('div', { class: 'stats-grid' }, [
          statCard('📤', 'primary', formatNumber(emails.sent), 'Emails Sent'),
          statCard('📥', 'success', formatNumber(emails.received), 'Emails Received'),
          statCard('⚠️', 'warning', formatNumber(emails.failed), 'Failed'),
          statCard('📊', 'secondary', formatNumber(emails.today), 'Today'),
        ]);
        
        const recentActivity = createElement('div', { class: 'recent-activity' }, [
          createElement('h3', { text: 'Recent Activity' }),
          createElement('ul', { class: 'activity-list' }, 
            activity.slice(0, 5).map(a => 
              createElement('li', { class: 'activity-item' }, [
                createElement('div', { class: 'activity-icon sent', html: '📧' }),
                createElement('div', { class: 'activity-content' }, [
                  createElement('div', { class: 'activity-title', text: `${a.count} emails` }),
                  createElement('div', { class: 'activity-time', text: formatDate(a.date) }),
                ]),
              ])
            )
          ),
        ]);
        
        container.appendChild(statsGrid);
        container.appendChild(recentActivity);
      }
    } catch (error) {
      spinner.hide(container);
      container.appendChild(createElement('p', { 
        class: 'text-error',
        text: 'Failed to load dashboard data' 
      }));
    }

    return this.dashboardLayout(container);
  },

  // Compose page
  compose() {
    if (!auth.requireAuth()) return null;

    const container = createElement('div', { class: 'compose-container' }, [
      createElement('div', { class: 'page-header' }, [
        createElement('h1', { class: 'page-title', text: 'Compose Email' }),
      ]),
      createElement('form', {
        class: 'compose-form',
        onsubmit: async (e) => {
          e.preventDefault();
          const formData = new FormData(e.target);
          
          try {
            const result = await api.emails.send({
              to: formData.get('to'),
              subject: formData.get('subject'),
              text: formData.get('text'),
            });
            
            if (result.success) {
              toast.success('Email queued for delivery!');
              router.navigate('/sent');
            }
          } catch (error) {
            toast.error(error.message || 'Failed to send email');
          }
        },
      }, [
        createElement('div', { class: 'compose-field' }, [
          createElement('label', { class: 'compose-label', text: 'To' }),
          createElement('input', {
            type: 'email',
            name: 'to',
            class: 'form-input',
            placeholder: 'recipient@example.com',
            required: true,
          }),
        ]),
        createElement('div', { class: 'compose-field' }, [
          createElement('label', { class: 'compose-label', text: 'Subject' }),
          createElement('input', {
            type: 'text',
            name: 'subject',
            class: 'form-input',
            placeholder: 'Email subject',
            required: true,
          }),
        ]),
        createElement('div', { class: 'compose-field' }, [
          createElement('label', { class: 'compose-label', text: 'Message' }),
          createElement('textarea', {
            name: 'text',
            class: 'form-textarea',
            placeholder: 'Type your message here...',
            rows: 10,
            required: true,
          }),
        ]),
        createElement('div', { class: 'compose-actions' }, [
          createElement('div', { class: 'compose-actions-left' }, [
            createElement('button', {
              type: 'button',
              class: 'btn btn-secondary',
              text: 'Save Draft',
            }),
          ]),
          createElement('div', { class: 'compose-actions-right' }, [
            createElement('button', {
              type: 'button',
              class: 'btn btn-secondary',
              text: 'Cancel',
              onclick: () => router.navigate('/dashboard'),
            }),
            createElement('button', {
              type: 'submit',
              class: 'btn btn-primary',
              text: 'Send Email',
            }),
          ]),
        ]),
      ]),
    ]);

    return this.dashboardLayout(container);
  },

  // Sent emails page
  async sent() {
    if (!auth.requireAuth()) return null;

    const container = createElement('div', {}, [
      createElement('div', { class: 'page-header' }, [
        createElement('h1', { class: 'page-title', text: 'Sent Emails' }),
      ]),
      createElement('div', { class: 'messages-list' }),
    ]);

    const listContainer = container.querySelector('.messages-list');
    spinner.show(listContainer);

    try {
      const result = await api.emails.listSent();
      spinner.hide(listContainer);

      if (result.success && result.data.emails.length > 0) {
        result.data.emails.forEach(email => {
          const item = createElement('div', { class: 'message-item' }, [
            createElement('div', { class: 'message-content' }, [
              createElement('div', { class: 'message-info' }, [
                createElement('div', { class: 'message-recipient', text: email.recipient }),
                createElement('div', { class: 'message-subject', text: email.subject }),
              ]),
              createElement('div', { class: 'message-meta' }, [
                badge(email.status, email.status === 'delivered' ? 'success' : 'warning'),
                createElement('span', { class: 'message-date', text: formatRelativeTime(email.createdAt) }),
              ]),
            ]),
          ]);
          listContainer.appendChild(item);
        });
      } else {
        listContainer.appendChild(emptyState(
          '📭',
          'No sent emails',
          'Emails you send will appear here',
          { text: 'Send Email', onClick: () => router.navigate('/compose') }
        ));
      }
    } catch (error) {
      spinner.hide(listContainer);
      toast.error('Failed to load emails');
    }

    return this.dashboardLayout(container);
  },

  // Simple placeholder pages
  domains() {
    if (!auth.requireAuth()) return null;
    return this.dashboardLayout(createElement('div', {}, [
      createElement('h1', { text: 'Domains' }),
      createElement('p', { text: 'Domain management coming soon...' }),
    ]));
  },

  apikeys() {
    if (!auth.requireAuth()) return null;
    return this.dashboardLayout(createElement('div', {}, [
      createElement('h1', { text: 'API Keys' }),
      createElement('p', { text: 'API key management coming soon...' }),
    ]));
  },

  // 404 page
  notFound() {
    return createElement('div', { class: 'error-page' }, [
      createElement('div', { class: 'error-code', text: '404' }),
      createElement('h1', { class: 'error-title', text: 'Page Not Found' }),
      createElement('p', { class: 'error-description', text: 'The page you are looking for does not exist.' }),
      createElement('button', {
        class: 'btn btn-primary',
        text: 'Go Home',
        onclick: () => router.navigate('/'),
      }),
    ]);
  },
};

// Initialize application
const initApp = () => {
  // Initialize theme
  theme.init();

  // Initialize auth
  auth.init();

  // Setup router
  router
    .register('/login', pages.login, { title: 'Sign In' })
    .register('/register', pages.register, { title: 'Sign Up' })
    .register('/dashboard', pages.dashboard, { title: 'Dashboard' })
    .register('/compose', pages.compose, { title: 'Compose' })
    .register('/sent', pages.sent, { title: 'Sent Emails' })
    .register('/domains', pages.domains, { title: 'Domains' })
    .register('/apikeys', pages.apikeys, { title: 'API Keys' })
    .register('/404', pages.notFound, { title: 'Not Found' })
    .register('/', () => {
      if (auth.checkAuth()) {
        router.navigate('/dashboard', true);
        return null;
      }
      router.navigate('/login', true);
      return null;
    })
    .beforeEach((to, from) => {
      // Update active nav link
      document.querySelectorAll('.nav-link').forEach(link => {
        link.classList.remove('active');
        if (link.getAttribute('href') === to.path) {
          link.classList.add('active');
        }
      });
      
      // Update header title
      const headerTitle = document.querySelector('.header-title');
      if (headerTitle && to.options.title) {
        headerTitle.textContent = to.options.title;
      }
      
      return true;
    })
    .init();

  // Hide loading screen
  const loadingScreen = document.getElementById('loading-screen');
  if (loadingScreen) {
    loadingScreen.style.opacity = '0';
    setTimeout(() => loadingScreen.remove(), 300);
  }

  console.log('✅ TPT Email Provider initialized');
};

// Start app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
