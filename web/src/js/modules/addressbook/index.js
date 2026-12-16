import $ from 'jquery';

export class AddressBook {
  constructor(composer) {
    this.composer = composer;
    this.contacts = [];
    this.selected = new Set();
    this.editing = null;
  }

  init() {
    $('#addressbook_add').on('click', () => this.openEditor());
    $('#addressbook_form').on('submit', (event) => {
      event.preventDefault();
      this.save();
    });
    $('#addressbook_select_all').on('change', (event) => {
      this.selected = event.currentTarget.checked
        ? new Set(this.contacts.map((contact) => contact.callsign))
        : new Set();
      this.render();
    });
    $('#addressbook_compose_selected').on('click', () => {
      this.compose(this.contacts.filter((contact) => this.selected.has(contact.callsign)).map((contact) => contact.callsign));
    });

    $('#addressbook_table tbody')
      .on('change', '.addressbook-select', (event) => {
        const callsign = $(event.currentTarget).closest('tr').data('callsign');
        if (event.currentTarget.checked) {
          this.selected.add(callsign);
        } else {
          this.selected.delete(callsign);
        }
        this.updateSelection();
      })
      .on('click', '.addressbook-edit', (event) => {
        this.openEditor($(event.currentTarget).closest('tr').data('callsign'));
      })
      .on('click', '.addressbook-delete', (event) => {
        this.remove($(event.currentTarget).closest('tr').data('callsign'));
      })
      .on('click', '.addressbook-compose', (event) => {
        this.compose([$(event.currentTarget).closest('tr').data('callsign')]);
      });
  }

  show() {
    $('#folder').hide();
    $('#addressbook').show();
    this.load();
  }

  hide() {
    $('#addressbook').hide();
    $('#folder').show();
  }

  showError(message) {
    $('#addressbook_error').text(message).show();
  }

  load() {
    $.getJSON('/api/addressbook')
      .done((contacts) => {
        $('#addressbook_error').hide();
        this.contacts = contacts;
        this.selected = new Set([...this.selected].filter((call) => contacts.some((c) => c.callsign === call)));
        this.render();
      })
      .fail((xhr) => this.showError(xhr.responseText || 'Adressbuch konnte nicht geladen werden.'));
  }

  render() {
    const tbody = $('#addressbook_table tbody').empty();
    this.contacts.forEach((contact) => {
      const row = $('<tr>').data('callsign', contact.callsign);
      const selection = $('<input type="checkbox" class="addressbook-select">')
        .prop('checked', this.selected.has(contact.callsign))
        .attr('aria-label', contact.callsign + ' markieren');
      row.append($('<td>').append(selection));
      row.append($('<td>').text(contact.callsign));
      row.append($('<td>').text(contact.name));
      const actions = $('<td class="addressbook-actions">');
      [
        ['addressbook-edit', 'pencil', 'Bearbeiten'],
        ['addressbook-delete', 'trash', 'Löschen'],
        ['addressbook-compose', 'envelope', 'E-Mail verfassen'],
      ].forEach(([cssClass, icon, title]) => {
        actions.append(
          $('<button type="button" class="btn btn-default btn-sm">')
            .addClass(cssClass)
            .attr({ title, 'aria-label': title + ': ' + contact.callsign })
            .append($('<span>').addClass('glyphicon glyphicon-' + icon))
        );
      });
      tbody.append(row.append(actions));
    });
    this.updateSelection();
  }

  updateSelection() {
    const checked = this.contacts.filter((contact) => this.selected.has(contact.callsign)).length;
    $('#addressbook_compose_selected').toggle(checked > 0);
    $('#addressbook_select_all')
      .prop('checked', this.contacts.length > 0 && checked === this.contacts.length)
      .prop('indeterminate', checked > 0 && checked < this.contacts.length);
  }

  openEditor(callsign = null) {
    const contact = this.contacts.find((entry) => entry.callsign === callsign);
    this.editing = contact ? contact.callsign : null;
    $('#addressbook_modal_title').text(contact ? 'Kontakt bearbeiten' : 'Kontakt hinzufügen');
    $('#addressbook_callsign').val(contact ? contact.callsign : '');
    $('#addressbook_name').val(contact ? contact.name : '');
    $('#addressbook_form_error').hide();
    $('#addressbook_modal').modal('show');
    $('#addressbook_modal').one('shown.bs.modal', () => $('#addressbook_callsign').focus());
  }

  save() {
    const callsign = $('#addressbook_callsign').val().trim().toUpperCase();
    const name = $('#addressbook_name').val().trim();
    if (!/^[A-Z0-9]{1,10}(?:-[0-9]{1,2})?$/.test(callsign) || !name) {
      $('#addressbook_form_error').text('Bitte gültiges Rufzeichen und Echtname eintragen.').show();
      return;
    }
    const editing = this.editing;
    const url = editing ? '/api/addressbook/' + encodeURIComponent(editing) : '/api/addressbook';
    $('#addressbook_save').prop('disabled', true);
    $.ajax({
      url,
      method: editing ? 'PUT' : 'POST',
      contentType: 'application/json',
      data: JSON.stringify({ callsign, name }),
    }).done(() => {
      if (editing && this.selected.delete(editing)) this.selected.add(callsign);
      $('#addressbook_modal').modal('hide');
      this.load();
    }).fail((xhr) => {
      $('#addressbook_form_error').text(xhr.responseText || 'Speichern fehlgeschlagen.').show();
    }).always(() => $('#addressbook_save').prop('disabled', false));
  }

  remove(callsign) {
    if (!window.confirm('Kontakt ' + callsign + ' wirklich löschen?')) return;
    $.ajax({
      url: '/api/addressbook/' + encodeURIComponent(callsign),
      method: 'DELETE',
    }).done(() => {
      this.selected.delete(callsign);
      this.load();
    }).fail((xhr) => this.showError(xhr.responseText || 'Löschen fehlgeschlagen.'));
  }

  compose(callsigns) {
    if (!callsigns.length) return;
    this.composer.close(true);
    $('#msg_to').tokenfield('setTokens', callsigns);
    $('#composer').modal('show');
    $('#msg_to-tokenfield').focus();
  }
}
