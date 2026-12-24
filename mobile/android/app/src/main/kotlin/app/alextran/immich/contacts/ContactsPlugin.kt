package app.alextran.immich.contacts

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.provider.ContactsContract.CommonDataKinds.Event
import android.provider.ContactsContract.Contacts
import android.provider.ContactsContract.Data
import io.flutter.embedding.engine.plugins.FlutterPlugin

private const val IS_BIRTHDAY = "${Data.MIMETYPE} = '${Event.CONTENT_ITEM_TYPE}' AND ${Event.TYPE} = ${Event.TYPE_BIRTHDAY}"

class ContactsPlugin : FlutterPlugin, ContactsApi {
  private var context: Context? = null

  override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    context = binding.applicationContext
    ContactsApi.setUp(binding.binaryMessenger, this)
  }

  override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    ContactsApi.setUp(binding.binaryMessenger, null)
    context = null
  }

  override fun birthdayContacts(): List<PhoneContact> = query(IS_BIRTHDAY, null)

  override fun birthdayContact(reference: String): PhoneContact? {
    val contact = Contacts.lookupContact(requireContext().contentResolver, Uri.parse(reference)) ?: return null
    val id = ContentUris.parseId(contact)
    return query("$IS_BIRTHDAY AND ${Data.CONTACT_ID} = ?", arrayOf(id.toString())).firstOrNull()
  }

  private fun query(selection: String, args: Array<String>?): List<PhoneContact> {
    val contacts = LinkedHashMap<Long, PhoneContact>()
    val columns = arrayOf(Data.CONTACT_ID, Data.LOOKUP_KEY, Data.DISPLAY_NAME_PRIMARY, Event.START_DATE)
    requireContext().contentResolver
      .query(Data.CONTENT_URI, columns, selection, args, "${Data.DISPLAY_NAME_PRIMARY} COLLATE LOCALIZED, ${Data._ID}")
      ?.use { cursor ->
        while (cursor.moveToNext()) {
          val birthday = cursor.getString(3) ?: continue
          val id = cursor.getLong(0)
          val known = contacts[id]
          contacts[id] = known?.copy(birthdays = known.birthdays + birthday) ?: PhoneContact(
            reference = Contacts.getLookupUri(id, cursor.getString(1)).toString(),
            name = cursor.getString(2).orEmpty(),
            birthdays = listOf(birthday),
          )
        }
      }
    return contacts.values.toList()
  }

  private fun requireContext(): Context = context ?: throw IllegalStateException("Not attached to an engine")
}
