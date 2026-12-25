export class InquiryCatalog {
  constructor(composer) {
    this.composer = composer;
    this.entries = [];
    this.selected = new Set();
    this.returnToComposer = false;
  }

  init() {
    $('#inquiriesBtn').on('click', () => {
      this.returnToComposer = true;
      this.selected.clear();
      $('#inquirySearch').val('');
      $('#inquiryCategory').val('');
      $('#inquiryModal').modal('show');
      this.refresh();
    });
    $('#inquiryModal').on('hidden.bs.modal', () => {
      if (this.returnToComposer) {
        const composer = $('#composer');
        if (composer.is(':visible')) {
          // Bootstrap 3 removes the body lock/focus trap when a stacked
          // modal closes. Restore them without closing or clearing the draft.
          $('body').addClass('modal-open');
          composer.data('bs.modal').enforceFocus();
          composer.trigger('focus');
        } else {
          composer.modal('show');
        }
      }
      this.returnToComposer = false;
    });
    $('#updateInquiryCatalog').on('click', (e) => {
      e.preventDefault();
      this.prepareRequest(['LIST']);
    });
    $('#requestInquiryList').on('click', () => this.prepareRequest(['LIST']));
    $('#useInquiries').on('click', () => this.prepareRequest([...this.selected]));
    $('#inquirySearch').on('input', () => this.render());
    $('#inquiryCategory').on('change', () => this.render());
    $('#importInquiryList').on('click', () => $('#inquiryCatalogFile').trigger('click'));
    $('#inquiryCatalogFile').on('change', (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) this.importFile(file);
    });
  }

  refresh() {
    $('#inquiryCatalogError').hide();
    $('#inquiryCatalogStatus').text('Checking for a catalog reply…');
    $('#importInquiryList').prop('disabled', true);
    this.entries = [];
    this.render();
    $.ajax({ url: '/api/inquirycatalog', method: 'POST', dataType: 'json' })
      .done((catalog) => this.setCatalog(catalog))
      .fail((xhr) => {
        this.showError(xhr.responseText || 'Unable to refresh inquiry catalog.');
        // A saved catalog is still useful if the mailbox cannot be read.
        $.getJSON('/api/inquirycatalog').done((catalog) => this.setCatalog(catalog));
      })
      .always(() => $('#importInquiryList').prop('disabled', false));
  }

  async importFile(file) {
    if (file.size > 2 * 1024 * 1024) {
      this.showError('Catalog files must be smaller than 2 MB.');
      return;
    }
    if (this.entries.length && !window.confirm('Replace the saved inquiry catalog with this file?')) return;
    $('#inquiryCatalogError').hide();
    $('#importInquiryList').prop('disabled', true);
    try {
      const catalog = await $.ajax({
        url: '/api/inquirycatalog/import',
        method: 'POST',
        data: await file.text(),
        contentType: 'text/plain; charset=UTF-8',
        dataType: 'json',
        processData: false,
      });
      this.selected.clear();
      this.setCatalog(catalog);
    } catch (error) {
      this.showError(error.responseText || 'Unable to import inquiry catalog.');
    } finally {
      $('#importInquiryList').prop('disabled', false);
    }
  }

  showError(message) {
    $('#inquiryCatalogError').text(message).show();
  }

  setCatalog(catalog) {
    this.entries = catalog.entries || [];
    const categories = [...new Set(this.entries.map((entry) => entry.category))];
    const select = $('#inquiryCategory');
    const previous = select.val();
    select.empty().append($('<option>').val('').text('All categories'));
    categories.forEach((category) => select.append($('<option>').val(category).text(category)));
    select.val(categories.includes(previous) ? previous : '');
    const summary = this.entries.length
      ? `${this.entries.length} entries · Updated ${new Date(catalog.updated).toLocaleString()}`
      : 'No inquiry catalog available. Request a catalog update or import a catalog file.';
    $('#inquiryCatalogStatus').text(summary);
    this.render();
  }

  render() {
    const search = ($('#inquirySearch').val() || '').trim().toLowerCase();
    const category = $('#inquiryCategory').val();
    const list = $('#inquiryList').empty();
    const matches = this.entries.filter((entry) =>
      (!category || category === entry.category) &&
      [entry.id, entry.description, entry.category].some((value) => (value || '').toLowerCase().includes(search))
    );
    // Group matching entries by category, keeping selection across filters.
    let previousCategory = null;
    matches.forEach((entry) => {
      if (entry.category !== previousCategory) {
        list.append($('<div class="list-group-item active">').text(entry.category));
        previousCategory = entry.category;
      }
      const label = $('<label class="list-group-item" style="display: flex; gap: 8px; align-items: flex-start; margin: 0">');
      const check = $('<input type="checkbox">').prop('checked', this.selected.has(entry.id));
      const body = $('<span style="min-width: 0; flex: 1">').append($('<strong>').text(entry.id));
      if (entry.description) body.append($('<div class="small">').text(entry.description));
      if (entry.size) body.append($('<div class="small text-muted">').text(`${entry.size.toLocaleString()} bytes`));
      check.on('change', () => {
        if (check.prop('checked')) this.selected.add(entry.id);
        else this.selected.delete(entry.id);
        list.find('input[type="checkbox"]').filter((i, input) => $(input).data('inquiry-id') === entry.id)
          .prop('checked', this.selected.has(entry.id));
        this.updateSelection();
      });
      check.data('inquiry-id', entry.id);
      list.append(label.append(check, body));
    });
    if (!matches.length && this.entries.length) list.append($('<p class="text-muted">').text('No matching inquiries.'));
    this.updateSelection();
  }

  updateSelection() {
    $('#inquirySelectionCount').text(`${this.selected.size} selected`);
    $('#useInquiries').prop('disabled', !this.selected.size);
  }

  prepareRequest(ids) {
    if (!ids.length) return;
    const hasDraft = ['#msg_to', '#msg_cc', '#msg_subject', '#msg_body'].some((id) => ($(id).val() || '').trim()) ||
      $('#msg_to-tokenfield').val() || $('#msg_cc-tokenfield').val() ||
      $('#msg_attachments_input')[0].files.length || $('#composer').data('in-reply-to');
    if (hasDraft && !window.confirm('Replace the current message with this Winlink inquiry?')) return;
    this.composer.close(true);
    $('#msg_to').tokenfield('setTokens', ['INQUIRY']);
    $('#msg_subject').val('REQUEST');
    $('#msg_body').val(ids.join('\n'));
    if ($('#inquiryModal').is(':visible')) {
      this.returnToComposer = true;
      $('#inquiryModal').modal('hide');
    } else {
      $('#composer').modal('show');
    }
  }
}
