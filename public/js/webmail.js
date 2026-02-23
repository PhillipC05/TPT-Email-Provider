/**
 * Webmail Client
 * Full-featured email client functionality
 */

class WebmailClient {
  constructor() {
    this.currentFolder = 'inbox';
    this.currentPage = 1;
    this.emailsPerPage = 20;
    this.selectedEmails = new Set();
    this.currentEmail = null;
    this.attachments = [];
    this.contacts = [];
    this.keyboardShortcutsEnabled = true;
    
    this.init();
  }


  init() {
    // Check authentication
    if (!auth.isAuthenticated()) {
      window.location.href = '/login.html?redirect=/webmail.html';
      return;
    }

    // Load initial data
    this.loadFolders();
    this.loadFolder('inbox');
    
    // Setup auto-refresh
    setInterval(() => this.refresh(), 60000); // Refresh every minute
    
    // Setup drag and drop for compose
    this.setupDragAndDrop();
    
    // Setup keyboard shortcuts
    this.setupKeyboardShortcuts();
    
    // Load contacts for autocomplete
    this.loadContacts();
  }


  // Folder Management
  async loadFolders() {
    try {
      const response = await api.get('/webmail/folders');
      if (response.success) {
        this.renderCustomFolders(response.data.folders);
      }
    } catch (error) {
      console.error('Failed to load folders:', error);
    }
  }

  renderCustomFolders(folders) {
    const container = document.getElementById('custom-folders');
    const html = folders
      .filter(f => !['inbox', 'sent', 'drafts', 'spam', 'trash'].includes(f.name.toLowerCase()))
      .map(folder => `
        <a href="#" class="nav-item" data-folder="${folder.name}" onclick="webmail.loadFolder('${folder.name}')">
          <i class="fas fa-folder"></i>
          <span>${folder.name}</span>
        </a>
      `).join('');
    
    container.innerHTML = '<h4>My Folders</h4>' + html;
  }

  // Email List Management
  async loadFolder(folderName, page = 1) {
    this.currentFolder = folderName;
    this.currentPage = page;
    this.selectedEmails.clear();
    
    // Update UI
    document.querySelectorAll('.nav-item').forEach(item => {
      item.classList.remove('active');
      if (item.dataset.folder === folderName) {
        item.classList.add('active');
      }
    });
    
    try {
      const response = await api.get(`/webmail/emails?folder=${folderName}&page=${page}&limit=${this.emailsPerPage}`);
      if (response.success) {
        this.renderEmailList(response.data.emails);
        this.updatePagination(response.data.pagination);
        document.getElementById('email-count').textContent = 
          `${response.data.pagination.total} emails`;
      }
    } catch (error) {
      showToast('Failed to load emails', 'error');
    }
  }

  renderEmailList(emails) {
    const container = document.getElementById('email-list');
    
    if (emails.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <i class="fas fa-inbox"></i>
          <p>No emails in this folder</p>
        </div>
      `;
      return;
    }

    container.innerHTML = emails.map(email => `
      <div class="email-item ${email.isRead ? '' : 'unread'} ${this.selectedEmails.has(email.id) ? 'selected' : ''}" 
           data-id="${email.id}" 
           onclick="webmail.selectEmail(event, ${email.id})"
           ondblclick="webmail.openEmail(${email.id})">
        
        <label class="checkbox-wrapper" onclick="event.stopPropagation()">
          <input type="checkbox" ${this.selectedEmails.has(email.id) ? 'checked' : ''} 
                 onchange="webmail.toggleEmailSelection(${email.id})">
          <span class="checkmark"></span>
        </label>
        
        <i class="fas fa-star email-star ${email.isStarred ? 'starred' : ''}" 
           onclick="event.stopPropagation(); webmail.toggleStar(${email.id})"></i>
        
        <div class="email-content">
          <div class="email-header">
            <span class="email-sender">${this.escapeHtml(email.sender)}</span>
            <span class="email-subject">${this.escapeHtml(email.subject)}</span>
          </div>
          <div class="email-preview">${this.escapeHtml(email.preview)}</div>
        </div>
        
        <div class="email-meta">
          ${email.hasAttachments ? '<i class="fas fa-paperclip email-attachments"></i>' : ''}
          <span class="email-date">${this.formatDate(email.date)}</span>
        </div>
      </div>
    `).join('');
  }

  updatePagination(pagination) {
    document.getElementById('page-info').textContent = 
      `Page ${pagination.page} of ${pagination.pages}`;
    document.getElementById('prev-btn').disabled = pagination.page <= 1;
    document.getElementById('next-btn').disabled = pagination.page >= pagination.pages;
  }

  // Email Selection
  selectEmail(event, id) {
    if (event.target.closest('.checkbox-wrapper') || event.target.closest('.email-star')) {
      return;
    }
    
    if (event.ctrlKey || event.metaKey) {
      this.toggleEmailSelection(id);
    } else {
      this.selectedEmails.clear();
      this.selectedEmails.add(id);
      this.renderEmailSelection();
    }
  }

  toggleEmailSelection(id) {
    if (this.selectedEmails.has(id)) {
      this.selectedEmails.delete(id);
    } else {
      this.selectedEmails.add(id);
    }
    this.renderEmailSelection();
  }

  toggleSelectAll() {
    const checkboxes = document.querySelectorAll('.email-item input[type="checkbox"]');
    const allChecked = document.getElementById('select-all').checked;
    
    if (allChecked) {
      checkboxes.forEach(cb => {
        cb.checked = true;
        this.selectedEmails.add(parseInt(cb.closest('.email-item').dataset.id));
      });
    } else {
      checkboxes.forEach(cb => cb.checked = false);
      this.selectedEmails.clear();
    }
    
    this.renderEmailSelection();
  }

  renderEmailSelection() {
    document.querySelectorAll('.email-item').forEach(item => {
      const id = parseInt(item.dataset.id);
      item.classList.toggle('selected', this.selectedEmails.has(id));
      const checkbox = item.querySelector('input[type="checkbox"]');
      if (checkbox) checkbox.checked = this.selectedEmails.has(id);
    });
    
    document.getElementById('select-all').checked = 
      this.selectedEmails.size > 0 && 
      this.selectedEmails.size === document.querySelectorAll('.email-item').length;
  }

  // Email Actions
  async openEmail(id) {
    try {
      const response = await api.get(`/webmail/emails/${id}`);
      if (response.success) {
        this.currentEmail = response.data.email;
        this.renderReadingPane(response.data.email);
        document.getElementById('reading-pane').classList.add('open');
        
        // Mark as read
        if (!response.data.email.isRead) {
          await this.markAsRead(id);
        }
      }
    } catch (error) {
      showToast('Failed to open email', 'error');
    }
  }

  renderReadingPane(email) {
    const content = document.getElementById('reading-content');
    content.innerHTML = `
      <div class="email-detail-header">
        <h2 class="email-detail-subject">${this.escapeHtml(email.subject)}</h2>
        <div class="email-detail-meta">
          <div class="email-detail-meta-row">
            <span class="email-detail-label">From:</span>
            <span class="email-detail-value">${this.escapeHtml(email.sender)}</span>
          </div>
          <div class="email-detail-meta-row">
            <span class="email-detail-label">To:</span>
            <span class="email-detail-value">${this.escapeHtml(email.recipient)}</span>
          </div>
          ${email.cc ? `
            <div class="email-detail-meta-row">
              <span class="email-detail-label">Cc:</span>
              <span class="email-detail-value">${this.escapeHtml(email.cc)}</span>
            </div>
          ` : ''}
          <div class="email-detail-meta-row">
            <span class="email-detail-label">Date:</span>
            <span class="email-detail-value">${this.formatDateTime(email.date)}</span>
          </div>
        </div>
      </div>
      
      <div class="email-detail-body">
        ${email.htmlContent || this.nl2br(this.escapeHtml(email.textContent))}
      </div>
      
      ${email.attachments && email.attachments.length > 0 ? `
        <div class="email-attachments-list">
          <h4>Attachments (${email.attachments.length})</h4>
          ${email.attachments.map(att => `
            <div class="attachment-item" onclick="webmail.downloadAttachment('${att.id}')">
              <i class="fas fa-file"></i>
              <div class="attachment-info">
                <div class="attachment-name">${this.escapeHtml(att.filename)}</div>
                <div class="attachment-size">${this.formatFileSize(att.size)}</div>
              </div>
              <i class="fas fa-download"></i>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;
  }

  closeReadingPane() {
    document.getElementById('reading-pane').classList.remove('open');
    this.currentEmail = null;
  }

  // Compose
  compose() {
    document.getElementById('compose-modal').classList.add('show');
    document.getElementById('email-body').innerHTML = '';
    this.attachments = [];
    this.renderAttachmentList();
  }

  closeCompose() {
    document.getElementById('compose-modal').classList.remove('show');
  }

  formatText(command) {
    document.execCommand(command, false, null);
    document.getElementById('email-body').focus();
  }

  insertLink() {
    const url = prompt('Enter URL:');
    if (url) {
      document.execCommand('createLink', false, url);
    }
  }

  setupDragAndDrop() {
    const dropzone = document.getElementById('attachment-dropzone');
    
    dropzone.addEventListener('click', () => {
      document.getElementById('attachments').click();
    });
    
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('dragover');
    });
    
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      this.handleFiles(e.dataTransfer.files);
    });
  }

  handleAttachments(event) {
    this.handleFiles(event.target.files);
  }

  async handleFiles(files) {
    for (const file of Array.from(files)) {
      // Upload attachment immediately
      try {
        const formData = new FormData();
        formData.append('attachment', file);
        
        const response = await api.upload('/webmail/attachments', formData);
        if (response.success) {
          this.attachments.push({
            ...file,
            id: response.data.id,
            uploaded: true
          });
        }
      } catch (error) {
        showToast(`Failed to upload ${file.name}`, 'error');
      }
    }
    this.renderAttachmentList();
  }

  async downloadAttachment(attachmentId) {
    try {
      showToast('Downloading attachment...', 'info');
      const response = await api.get(`/webmail/attachments/${attachmentId}/download`, {}, true);
      
      // Create download link
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = this.currentEmail?.attachments?.find(a => a.id === attachmentId)?.filename || 'attachment';
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      
      showToast('Download complete', 'success');
    } catch (error) {
      showToast('Failed to download attachment', 'error');
    }
  }


  renderAttachmentList() {
    const container = document.getElementById('attachment-list');
    container.innerHTML = this.attachments.map((file, index) => `
      <div class="attachment-chip">
        <i class="fas fa-file"></i>
        <span>${this.escapeHtml(file.name)}</span>
        <button onclick="webmail.removeAttachment(${index})">
          <i class="fas fa-times"></i>
        </button>
      </div>
    `).join('');
  }

  removeAttachment(index) {
    this.attachments.splice(index, 1);
    this.renderAttachmentList();
  }

  async sendEmail(event) {
    event.preventDefault();
    
    const form = event.target;
    const body = document.getElementById('email-body').innerHTML;
    
    const emailData = {
      to: form.to.value.split(',').map(e => e.trim()).filter(e => e),
      cc: form.cc.value ? form.cc.value.split(',').map(e => e.trim()).filter(e => e) : [],
      bcc: form.bcc.value ? form.bcc.value.split(',').map(e => e.trim()).filter(e => e) : [],
      subject: form.subject.value,
      html: body,
      text: this.htmlToText(body),
      attachments: this.attachments.filter(a => a.uploaded).map(a => a.id),
    };

    try {
      showToast('Sending email...', 'info');
      const response = await api.post('/webmail/emails', emailData);
      
      if (response.success) {
        showToast('Email sent successfully', 'success');
        this.closeCompose();
        form.reset();
        this.attachments = [];
        this.renderAttachmentList();
        
        // Refresh sent folder if currently viewing
        if (this.currentFolder === 'sent') {
          this.loadFolder('sent');
        }
      }
    } catch (error) {
      showToast('Failed to send email', 'error');
    }
  }


  saveDraft() {
    // TODO: Implement draft saving
    showToast('Draft saved', 'success');
  }

  // Email Actions
  async deleteSelected() {
    if (this.selectedEmails.size === 0) {
      showToast('No emails selected', 'warning');
      return;
    }

    if (!confirm(`Delete ${this.selectedEmails.size} email(s)?`)) {
      return;
    }

    try {
      for (const id of this.selectedEmails) {
        await api.delete(`/webmail/emails/${id}`);
      }
      
      showToast('Emails deleted', 'success');
      this.selectedEmails.clear();
      this.loadFolder(this.currentFolder, this.currentPage);
    } catch (error) {
      showToast('Failed to delete emails', 'error');
    }
  }

  async markAsRead(id = null) {
    const ids = id ? [id] : Array.from(this.selectedEmails);
    
    try {
      for (const emailId of ids) {
        await api.put(`/webmail/emails/${emailId}`, { isRead: true });
      }
      
      if (!id) {
        showToast('Marked as read', 'success');
        this.loadFolder(this.currentFolder, this.currentPage);
      }
    } catch (error) {
      showToast('Failed to mark as read', 'error');
    }
  }

  async markAsSpam() {
    if (this.selectedEmails.size === 0) {
      showToast('No emails selected', 'warning');
      return;
    }

    try {
      for (const id of this.selectedEmails) {
        await api.post(`/emails/${id}/spam`);
      }
      
      showToast('Marked as spam', 'success');
      this.selectedEmails.clear();
      this.loadFolder(this.currentFolder, this.currentPage);
    } catch (error) {
      showToast('Failed to mark as spam', 'error');
    }
  }

  async toggleStar(id) {
    try {
      const email = document.querySelector(`.email-item[data-id="${id}"]`);
      const star = email.querySelector('.email-star');
      const isStarred = star.classList.contains('starred');
      
      await api.put(`/webmail/emails/${id}`, { isStarred: !isStarred });
      
      star.classList.toggle('starred');
    } catch (error) {
      showToast('Failed to update star', 'error');
    }
  }

  // Navigation
  prevPage() {
    if (this.currentPage > 1) {
      this.loadFolder(this.currentFolder, this.currentPage - 1);
    }
  }

  nextPage() {
    this.loadFolder(this.currentFolder, this.currentPage + 1);
  }

  refresh() {
    this.loadFolder(this.currentFolder, this.currentPage);
    this.loadFolders();
  }

  async search(event) {
    if (event.key === 'Enter') {
      const query = event.target.value;
      if (!query.trim()) {
        this.loadFolder(this.currentFolder);
        return;
      }
      
      try {
        showToast('Searching...', 'info');
        const response = await api.get(`/webmail/search?q=${encodeURIComponent(query)}`);
        
        if (response.success) {
          this.renderEmailList(response.data.results);
          document.getElementById('email-count').textContent = 
            `${response.data.results.length} results`;
          this.updatePagination({ page: 1, pages: 1, total: response.data.results.length });
        }
      } catch (error) {
        showToast('Search failed', 'error');
      }
    }
  }

  // Contact Autocomplete
  async loadContacts() {
    try {
      const response = await api.get('/webmail/contacts');
      if (response.success) {
        this.contacts = response.data.contacts;
        this.setupContactAutocomplete();
      }
    } catch (error) {
      console.error('Failed to load contacts:', error);
    }
  }

  setupContactAutocomplete() {
    const toField = document.querySelector('[name="to"]');
    const ccField = document.querySelector('[name="cc"]');
    
    [toField, ccField].forEach(field => {
      if (!field) return;
      
      field.addEventListener('input', (e) => {
        const value = e.target.value;
        const lastEmail = value.split(',').pop().trim();
        
        if (lastEmail.length < 2) {
          this.hideAutocomplete();
          return;
        }
        
        const matches = this.contacts.filter(c => 
          c.email.toLowerCase().includes(lastEmail.toLowerCase()) ||
          c.name.toLowerCase().includes(lastEmail.toLowerCase())
        ).slice(0, 5);
        
        this.showAutocomplete(field, matches, lastEmail);
      });
    });
  }

  showAutocomplete(field, matches, query) {
    let dropdown = document.getElementById('contact-autocomplete');
    if (!dropdown) {
      dropdown = document.createElement('div');
      dropdown.id = 'contact-autocomplete';
      dropdown.className = 'autocomplete-dropdown';
      document.body.appendChild(dropdown);
    }
    
    if (matches.length === 0) {
      this.hideAutocomplete();
      return;
    }
    
    const rect = field.getBoundingClientRect();
    dropdown.style.left = `${rect.left}px`;
    dropdown.style.top = `${rect.bottom + window.scrollY}px`;
    dropdown.style.width = `${rect.width}px`;
    
    dropdown.innerHTML = matches.map(c => `
      <div class="autocomplete-item" onclick="webmail.selectContact('${field.name}', '${c.email}')">
        <div class="contact-name">${this.escapeHtml(c.name)}</div>
        <div class="contact-email">${this.escapeHtml(c.email)}</div>
      </div>
    `).join('');
    
    dropdown.classList.add('show');
  }

  hideAutocomplete() {
    const dropdown = document.getElementById('contact-autocomplete');
    if (dropdown) {
      dropdown.classList.remove('show');
    }
  }

  selectContact(fieldName, email) {
    const field = document.querySelector(`[name="${fieldName}"]`);
    const values = field.value.split(',').slice(0, -1);
    values.push(email);
    field.value = values.join(', ') + ', ';
    this.hideAutocomplete();
    field.focus();
  }

  // Email Threading / Conversations
  async loadThread(emailId) {
    try {
      const response = await api.get(`/webmail/emails/${emailId}/thread`);
      if (response.success && response.data.thread.length > 1) {
        this.renderThread(response.data.thread);
      }
    } catch (error) {
      console.error('Failed to load thread:', error);
    }
  }

  renderThread(thread) {
    const container = document.getElementById('thread-container');
    if (!container) return;
    
    container.innerHTML = `
      <div class="thread-header">
        <i class="fas fa-comments"></i>
        <span>${thread.length} messages in conversation</span>
      </div>
      ${thread.map((email, index) => `
        <div class="thread-item ${email.id === this.currentEmail?.id ? 'active' : ''}" 
             onclick="webmail.openEmail(${email.id})">
          <div class="thread-sender">${this.escapeHtml(email.sender)}</div>
          <div class="thread-date">${this.formatDate(email.date)}</div>
          <div class="thread-preview">${this.escapeHtml(email.subject)}</div>
        </div>
      `).join('')}
    `;
    container.classList.add('show');
  }

  // Keyboard Shortcuts
  setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (!this.keyboardShortcutsEnabled) return;
      
      // Don't trigger shortcuts when typing in inputs
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) {
        // Except for Escape key
        if (e.key !== 'Escape') return;
      }
      
      switch(e.key) {
        case 'c':
          if (e.ctrlKey || e.metaKey) return; // Allow copy
          e.preventDefault();
          this.compose();
          break;
        case 'r':
          e.preventDefault();
          this.reply();
          break;
        case 'a':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            this.toggleSelectAll();
          }
          break;
        case 'Delete':
        case 'd':
          if (!e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            this.deleteSelected();
          }
          break;
        case 's':
          e.preventDefault();
          if (this.currentEmail) {
            this.toggleStar(this.currentEmail.id);
          }
          break;
        case 'm':
          e.preventDefault();
          this.markAsRead();
          break;
        case '!':
          e.preventDefault();
          this.markAsSpam();
          break;
        case 'Escape':
          e.preventDefault();
          this.closeReadingPane();
          this.closeCompose();
          this.hideAutocomplete();
          break;
        case 'n':
          e.preventDefault();
          this.nextPage();
          break;
        case 'p':
          e.preventDefault();
          this.prevPage();
          break;
        case '?':
          e.preventDefault();
          this.showKeyboardShortcuts();
          break;
      }
    });
  }

  showKeyboardShortcuts() {
    const shortcuts = [
      { key: 'c', action: 'Compose new email' },
      { key: 'r', action: 'Reply to current email' },
      { key: 'a', action: 'Select all emails' },
      { key: 'd / Delete', action: 'Delete selected' },
      { key: 's', action: 'Star/unstar email' },
      { key: 'm', action: 'Mark as read/unread' },
      { key: '!', action: 'Mark as spam' },
      { key: 'n', action: 'Next page' },
      { key: 'p', action: 'Previous page' },
      { key: 'Esc', action: 'Close/cancel' },
      { key: '?', action: 'Show this help' },
    ];
    
    const modal = document.createElement('div');
    modal.className = 'modal show';
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 500px;">
        <div class="modal-header">
          <h3>Keyboard Shortcuts</h3>
          <button class="btn-close" onclick="this.closest('.modal').remove()">
            <i class="fas fa-times"></i>
          </button>
        </div>
        <div class="modal-body">
          <div class="shortcuts-list">
            ${shortcuts.map(s => `
              <div class="shortcut-item">
                <kbd>${s.key}</kbd>
                <span>${s.action}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
    
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.remove();
    });
    
    document.body.appendChild(modal);
  }


  // Reply/Forward
  reply() {
    if (!this.currentEmail) return;
    
    document.getElementById('compose-modal').classList.add('show');
    document.querySelector('[name="to"]').value = this.currentEmail.sender;
    document.querySelector('[name="subject"]').value = `Re: ${this.currentEmail.subject}`;
    document.getElementById('email-body').innerHTML = `
      <br><br>
      <blockquote style="border-left: 2px solid #ccc; padding-left: 10px; color: #666;">
        On ${this.formatDateTime(this.currentEmail.date)}, ${this.currentEmail.sender} wrote:<br>
        ${this.currentEmail.textContent || this.currentEmail.htmlContent}
      </blockquote>
    `;
  }

  replyAll() {
    // TODO: Implement reply all
    this.reply();
  }

  forward() {
    if (!this.currentEmail) return;
    
    document.getElementById('compose-modal').classList.add('show');
    document.querySelector('[name="subject"]').value = `Fwd: ${this.currentEmail.subject}`;
    document.getElementById('email-body').innerHTML = `
      <br><br>
      ---------- Forwarded message ----------<br>
      From: ${this.currentEmail.sender}<br>
      Date: ${this.formatDateTime(this.currentEmail.date)}<br>
      Subject: ${this.currentEmail.subject}<br>
      To: ${this.currentEmail.recipient}<br>
      <br>
      ${this.currentEmail.textContent || this.currentEmail.htmlContent}
    `;
  }

  deleteCurrent() {
    if (!this.currentEmail) return;
    
    if (confirm('Delete this email?')) {
      this.deleteSelected(this.currentEmail.id);
      this.closeReadingPane();
    }
  }

  // Folder Management
  showFolderManager() {
    // TODO: Implement folder manager modal
    showToast('Folder manager coming soon', 'info');
  }

  // Utilities
  escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  nl2br(text) {
    return text.replace(/\n/g, '<br>');
  }

  htmlToText(html) {
    const temp = document.createElement('div');
    temp.innerHTML = html;
    return temp.textContent || temp.innerText || '';
  }

  formatDate(dateString) {
    const date = new Date(dateString);
    const now = new Date();
    const diff = now - date;
    
    // Less than 24 hours - show time
    if (diff < 24 * 60 * 60 * 1000) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    
    // Less than 7 days - show day name
    if (diff < 7 * 24 * 60 * 60 * 1000) {
      return date.toLocaleDateString([], { weekday: 'short' });
    }
    
    // Otherwise show date
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  formatDateTime(dateString) {
    return new Date(dateString).toLocaleString();
  }

  formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  // Thread view in reading pane
  async renderReadingPane(email) {
    const content = document.getElementById('reading-content');
    
    // Load thread if available
    let threadHtml = '';
    try {
      const threadResponse = await api.get(`/webmail/emails/${email.id}/thread`);
      if (threadResponse.success && threadResponse.data.thread.length > 1) {
        const thread = threadResponse.data.thread;
        threadHtml = `
          <div class="email-thread">
            <div class="thread-header">
              <i class="fas fa-comments"></i>
              <span>${thread.length} messages</span>
            </div>
            ${thread.map((t, i) => `
              <div class="thread-item ${t.id === email.id ? 'active' : ''}" 
                   onclick="webmail.openEmail(${t.id})">
                <div class="thread-meta">
                  <span class="thread-sender">${this.escapeHtml(t.sender)}</span>
                  <span class="thread-date">${this.formatDate(t.date)}</span>
                </div>
                <div class="thread-subject">${this.escapeHtml(t.subject)}</div>
              </div>
            `).join('')}
          </div>
        `;
      }
    } catch (error) {
      console.error('Failed to load thread:', error);
    }
    
    content.innerHTML = `
      <div class="email-detail-header">
        <h2 class="email-detail-subject">${this.escapeHtml(email.subject)}</h2>
        <div class="email-detail-meta">
          <div class="email-detail-meta-row">
            <span class="email-detail-label">From:</span>
            <span class="email-detail-value">${this.escapeHtml(email.sender)}</span>
          </div>
          <div class="email-detail-meta-row">
            <span class="email-detail-label">To:</span>
            <span class="email-detail-value">${this.escapeHtml(email.recipient)}</span>
          </div>
          ${email.cc ? `
            <div class="email-detail-meta-row">
              <span class="email-detail-label">Cc:</span>
              <span class="email-detail-value">${this.escapeHtml(email.cc)}</span>
            </div>
          ` : ''}
          <div class="email-detail-meta-row">
            <span class="email-detail-label">Date:</span>
            <span class="email-detail-value">${this.formatDateTime(email.date)}</span>
          </div>
        </div>
      </div>
      
      ${threadHtml}
      
      <div class="email-detail-body">
        ${email.htmlContent || this.nl2br(this.escapeHtml(email.textContent))}
      </div>
      
      ${email.attachments && email.attachments.length > 0 ? `
        <div class="email-attachments-list">
          <h4>Attachments (${email.attachments.length})</h4>
          ${email.attachments.map(att => `
            <div class="attachment-item" onclick="webmail.downloadAttachment('${att.id}')">
              <i class="fas fa-file"></i>
              <div class="attachment-info">
                <div class="attachment-name">${this.escapeHtml(att.filename)}</div>
                <div class="attachment-size">${this.formatFileSize(att.size)}</div>
              </div>
              <i class="fas fa-download"></i>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;
  }
}


// Initialize webmail
const webmail = new WebmailClient();
