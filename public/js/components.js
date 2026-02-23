/**
 * TPT Email Provider - UI Components
 */

// Toast notification system
const toast = {
  container: null,

  init() {
    if (!this.container) {
      this.container = createElement('div', { class: 'toast-container' });
      document.body.appendChild(this.container);
    }
  },

  show(message, type = 'info', duration = 5000) {
    this.init();

    const toastEl = createElement('div', {
      class: `toast toast-${type}`,
    }, [
      createElement('span', { text: message }),
    ]);

    this.container.appendChild(toastEl);

    // Auto remove
    setTimeout(() => {
      toastEl.style.animation = 'slideIn 0.3s ease-out reverse';
      setTimeout(() => {
        toastEl.remove();
      }, 300);
    }, duration);
  },

  success(message, duration) {
    this.show(message, 'success', duration);
  },

  error(message, duration) {
    this.show(message, 'error', duration);
  },

  warning(message, duration) {
    this.show(message, 'warning', duration);
  },

  info(message, duration) {
    this.show(message, 'info', duration);
  },
};

// Modal system
const modal = {
  activeModal: null,

  create(title, content, buttons = []) {
    const backdrop = createElement('div', { class: 'modal-backdrop' });
    const modalEl = createElement('div', { class: 'modal' });
    
    const header = createElement('div', { class: 'modal-header' }, [
      createElement('h3', { class: 'modal-title', text: title }),
      createElement('button', {
        class: 'modal-close',
        html: '&times;',
        onclick: () => this.close(),
      }),
    ]);
    
    const body = createElement('div', { class: 'modal-body' });
    if (typeof content === 'string') {
      body.innerHTML = content;
    } else {
      body.appendChild(content);
    }
    
    const footer = createElement('div', { class: 'modal-footer' });
    buttons.forEach(btn => {
      const btnEl = createElement('button', {
        class: `btn ${btn.class || 'btn-secondary'}`,
        text: btn.text,
        onclick: () => {
          if (btn.onClick) btn.onClick();
          if (btn.close !== false) this.close();
        },
      });
      footer.appendChild(btnEl);
    });
    
    modalEl.appendChild(header);
    modalEl.appendChild(body);
    modalEl.appendChild(footer);
    backdrop.appendChild(modalEl);
    
    return backdrop;
  },

  open(title, content, buttons) {
    this.close();
    const modalEl = this.create(title, content, buttons);
    document.body.appendChild(modalEl);
    this.activeModal = modalEl;
    
    // Trigger animation
    requestAnimationFrame(() => {
      modalEl.classList.add('active');
    });
    
    // Close on backdrop click
    modalEl.addEventListener('click', (e) => {
      if (e.target === modalEl) this.close();
    });
    
    // Close on escape
    const escapeHandler = (e) => {
      if (e.key === 'Escape') {
        this.close();
        document.removeEventListener('keydown', escapeHandler);
      }
    };
    document.addEventListener('keydown', escapeHandler);
  },

  close() {
    if (this.activeModal) {
      this.activeModal.classList.remove('active');
      setTimeout(() => {
        this.activeModal?.remove();
        this.activeModal = null;
      }, 300);
    }
  },

  confirm(title, message, onConfirm, onCancel) {
    this.open(title, 
      createElement('p', { text: message }),
      [
        { text: 'Cancel', class: 'btn-secondary', onClick: onCancel },
        { text: 'Confirm', class: 'btn-primary', onClick: onConfirm },
      ]
    );
  },

  alert(title, message) {
    this.open(title,
      createElement('p', { text: message }),
      [{ text: 'OK', class: 'btn-primary' }]
    );
  },
};

// Loading spinner
const spinner = {
  show(container) {
    const el = createElement('div', { class: 'page-loading' }, [
      createElement('div', { class: 'spinner' }),
      createElement('p', { text: 'Loading...' }),
    ]);
    
    if (container) {
      container.innerHTML = '';
      container.appendChild(el);
    }
    return el;
  },

  hide(container) {
    if (container) {
      const loading = container.querySelector('.page-loading');
      if (loading) loading.remove();
    }
  },
};

// Form validation
const validate = {
  required(value) {
    return value && value.trim() !== '' ? null : 'This field is required';
  },

  email(value) {
    if (!value) return null;
    return isValidEmail(value) ? null : 'Please enter a valid email address';
  },

  minLength(value, min) {
    if (!value) return null;
    return value.length >= min ? null : `Must be at least ${min} characters`;
  },

  maxLength(value, max) {
    if (!value) return null;
    return value.length <= max ? null : `Must be no more than ${max} characters`;
  },

  match(value, matchValue, fieldName) {
    return value === matchValue ? null : `Must match ${fieldName}`;
  },

  // Validate form fields
  form(fields) {
    const errors = {};
    let isValid = true;

    Object.entries(fields).forEach(([name, config]) => {
      const { value, rules = [] } = config;
      
      for (const rule of rules) {
        let error = null;
        
        if (typeof rule === 'function') {
          error = rule(value);
        } else if (rule === 'required') {
          error = this.required(value);
        } else if (rule === 'email') {
          error = this.email(value);
        } else if (rule.startsWith('min:')) {
          const min = parseInt(rule.split(':')[1]);
          error = this.minLength(value, min);
        } else if (rule.startsWith('max:')) {
          const max = parseInt(rule.split(':')[1]);
          error = this.maxLength(value, max);
        }
        
        if (error) {
          errors[name] = error;
          isValid = false;
          break;
        }
      }
    });

    return { isValid, errors };
  },
};

// Empty state component
const emptyState = (icon, title, description, action = null) => {
  return createElement('div', { class: 'empty-state' }, [
    createElement('div', { class: 'empty-state-icon', html: icon }),
    createElement('h3', { class: 'empty-state-title', text: title }),
    createElement('p', { class: 'empty-state-description', text: description }),
    action ? createElement('button', {
      class: 'btn btn-primary',
      text: action.text,
      onclick: action.onClick,
    }) : null,
  ]);
};

// Stats card component
const statCard = (icon, iconClass, value, label, change = null) => {
  const card = createElement('div', { class: 'stat-card' }, [
    createElement('div', { class: 'stat-header' }, [
      createElement('div', { class: `stat-icon ${iconClass}`, html: icon }),
    ]),
    createElement('div', { class: 'stat-value', text: value }),
    createElement('div', { class: 'stat-label', text: label }),
  ]);
  
  if (change) {
    const changeEl = createElement('div', {
      class: `stat-change ${change.positive ? 'positive' : 'negative'}`,
      text: `${change.positive ? '↑' : '↓'} ${change.value}`,
    });
    card.appendChild(changeEl);
  }
  
  return card;
};

// Badge component
const badge = (text, type = 'secondary') => {
  return createElement('span', {
    class: `badge badge-${type}`,
    text,
  });
};

// Export components
window.toast = toast;
window.modal = modal;
window.spinner = spinner;
window.validate = validate;
window.emptyState = emptyState;
window.statCard = statCard;
window.badge = badge;
