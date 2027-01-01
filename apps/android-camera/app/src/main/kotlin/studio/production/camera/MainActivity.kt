package studio.production.camera

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.OrientationEventListener
import android.view.Surface
import android.view.View
import android.view.WindowInsets
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.Chronometer
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

private val SIZES = listOf(Triple("480p", 640, 480), Triple("720p", 1280, 720), Triple("1080p", 1920, 1080))
private val RATES = listOf(25, 30, 60)
private const val LIVE = "#E0564A"
private const val WAITING = "#CFA662"
private const val IDLE = "#858A92"
private val WAITS = longArrayOf(500, 1000, 2000, 4000, 5000)

class MainActivity : ComponentActivity() {
    private lateinit var store: Store
    private var camera: CameraSource? = null
    private var link: Link? = null
    private var session: Job? = null
    private var invitation: Invitation? = null
    private var running = false
    private var scanning = false
    private var attempt = 0
    private var problem: String? = null
    private var rotation = Surface.ROTATION_0
    private var filling = false
    private var needsSettings = false
    private var microphone: Microphone? = null
    private var sound = "off"
    private var visible = false
    private var peak = 0f

    private val status by lazy { findViewById<TextView>(R.id.status) }
    private val note by lazy { findViewById<TextView>(R.id.note) }
    private val clock by lazy { findViewById<Chronometer>(R.id.clock) }
    private val sheet by lazy { findViewById<View>(R.id.sheet) }
    private val controls by lazy { findViewById<LinearLayout>(R.id.controls) }
    private val setup by lazy { findViewById<View>(R.id.setup) }
    private val micButton by lazy { findViewById<ImageButton>(R.id.mic) }
    private val level by lazy { findViewById<ImageView>(R.id.level) }
    private val message by lazy { findViewById<TextView>(R.id.message) }
    private val details by lazy { findViewById<TextView>(R.id.details) }
    private val connect by lazy { findViewById<Button>(R.id.connect) }
    private val scan by lazy { findViewById<Button>(R.id.scan) }

    private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed -> if (allowed) openCamera() else askInSettings() }
    private val micPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed -> if (allowed) updateMicrophone() else { showMicrophone("blocked"); say("Picture only: the microphone is not allowed. Tap No mic to allow it.") } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContentView(R.layout.main)
        findViewById<View>(R.id.overlay).setOnApplyWindowInsetsListener { view, insets ->
            val pad = (12 * resources.displayMetrics.density).toInt()
            if (Build.VERSION.SDK_INT >= 30) { val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()); view.setPadding(bars.left + pad, bars.top + pad, bars.right + pad, bars.bottom + pad) }
            else @Suppress("DEPRECATION") view.setPadding(insets.systemWindowInsetLeft + pad, insets.systemWindowInsetTop + pad, insets.systemWindowInsetRight + pad, insets.systemWindowInsetBottom + pad)
            insets
        }
        store = Store(this)
        WirelessLink.prepare(this)
        connect.setOnClickListener { if (needsSettings) startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) else start() }
        scan.setOnClickListener { scanCode(!scanning) }
        findViewById<View>(R.id.flip).setOnClickListener { flip() }
        findViewById<View>(R.id.stop).setOnClickListener { stop("Stopped.") }
        findViewById<View>(R.id.more).setOnClickListener { showSheet(true) }
        findViewById<View>(R.id.done).setOnClickListener { showSheet(false) }
        micButton.setOnClickListener { tapMicrophone() }
        onBackPressedDispatcher.addCallback(this) { if (sheet.visibility == View.VISIBLE) showSheet(false) else if (scanning) scanCode(false) else { isEnabled = false; onBackPressedDispatcher.onBackPressed(); isEnabled = true } }
        arrange(resources.configuration)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        turned.enable()
        lifecycleScope.launch { while (isActive) { delay(2000); report() } }
        lifecycleScope.launch { while (isActive) { delay(80); showLevel() } }
        showIdle(null)
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) openCamera() else permission.launch(Manifest.permission.CAMERA)
        accept(intent)
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); accept(intent) }
    /** The computer opens the app over USB with a pairing code. */
    private fun accept(intent: Intent?) {
        val link = intent?.data?.toString()?.let(Invitation::parse) ?: return
        intent.data = null
        // Any app could send this link. It can only ever point at the cable, never at another address.
        if (link.cable) invite(link)
    }

    /** Held sideways, as for filming, the controls move under the right thumb and leave the picture clear. */
    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); arrange(newConfig) }
    private fun arrange(configuration: Configuration) {
        val sideways = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        val narrow = if (sideways) (400 * resources.displayMetrics.density).toInt() else FrameLayout.LayoutParams.MATCH_PARENT
        controls.orientation = if (sideways) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
        controls.layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, if (sideways) Gravity.END or Gravity.CENTER_VERTICAL else Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL)
        for (i in 0 until controls.childCount) controls.getChildAt(i).let { group -> (group.layoutParams as LinearLayout.LayoutParams).let { it.setMargins(it.leftMargin, if (sideways) 0 else it.leftMargin, it.rightMargin, if (sideways) 0 else it.leftMargin); group.layoutParams = it } }
        for (panel in listOf(setup, sheet)) panel.layoutParams = FrameLayout.LayoutParams(narrow, FrameLayout.LayoutParams.WRAP_CONTENT, if (sideways) Gravity.END or Gravity.CENTER_VERTICAL else Gravity.BOTTOM)
    }
    private fun showSheet(open: Boolean) { sheet.visibility = if (open) View.VISIBLE else View.GONE; if (open) report() }
    private fun showStatus(text: String, colour: String) { status.text = text; findViewById<View>(R.id.light).backgroundTintList = ColorStateList.valueOf(Color.parseColor(colour)) }
    /** Something the person filming should know while the camera runs. */
    private fun say(text: String?) { note.text = text; note.visibility = if (text == null) View.GONE else View.VISIBLE }

    private fun tapMicrophone() {
        if (sound == "blocked" && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            // Android stops asking after two refusals. The setting is then the only way.
            if (shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) micPermission.launch(Manifest.permission.RECORD_AUDIO)
            else startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
            return
        }
        if (sound != "blocked") store.microphone = !store.microphone
        updateMicrophone()
    }
    /** Opens or closes the microphone to match what was chosen. It is only ever open while the camera is live. */
    private fun updateMicrophone() {
        microphone?.close()
        microphone = null
        if (!running || !visible || !store.microphone) { showMicrophone("off"); return }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            if (sound != "blocked") micPermission.launch(Manifest.permission.RECORD_AUDIO)
            return
        }
        try {
            microphone = Microphone({ packet, loud -> link?.sound(packet); if (loud > peak) peak = loud }) { runOnUiThread { if (running) { showMicrophone("blocked"); say("The microphone stopped. Tap No mic to open it again.") } } }
            say(null)
            showMicrophone("on")
        } catch (e: Exception) { showMicrophone("blocked"); say("Picture only: ${e.message ?: "the microphone could not be opened."} Tap No mic to try again.") }
    }
    private fun showMicrophone(state: String) {
        sound = state
        val text = getString(when (state) { "on" -> R.string.mic_on; "off" -> R.string.mic_off; else -> R.string.mic_blocked })
        micButton.contentDescription = text
        findViewById<TextView>(R.id.mic_text).text = text
        micButton.setImageResource(if (state == "on") R.drawable.ic_mic else R.drawable.ic_mic_off)
        micButton.setBackgroundResource(if (state == "on") R.drawable.disc else R.drawable.disc_off)
        micButton.imageTintList = ColorStateList.valueOf(if (state == "on") Color.WHITE else Color.parseColor("#17181A"))
        link?.send(info())
    }
    private fun showLevel() {
        val db = if (sound == "on" && peak > 0.001f) 20 * kotlin.math.log10(peak) else -60f
        peak = 0f
        level.setImageLevel(((db + 60) / 60 * 10_000).toInt().coerceIn(0, 10_000))
    }
    override fun onStart() { super.onStart(); visible = true; if (link != null) updateMicrophone() }
    override fun onStop() { visible = false; microphone?.close(); microphone = null; super.onStop() }

    override fun onDestroy() {
        microphone?.close()
        turned.disable()
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        session?.cancel()
        link?.close()
        camera?.close()
        super.onDestroy()
    }

    /** A new network, or the old one returning, is a reason to try again at once. */
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { runOnUiThread { if (running && link == null) { attempt = 0; begin(0) } } }
    }
    private val turned by lazy {
        object : OrientationEventListener(this) {
            override fun onOrientationChanged(degrees: Int) {
                if (degrees == ORIENTATION_UNKNOWN) return
                val next = when (degrees) { in 60..120 -> Surface.ROTATION_270; in 150..210 -> Surface.ROTATION_180; in 240..300 -> Surface.ROTATION_90; in 0..30, in 330..359 -> Surface.ROTATION_0; else -> return }
                if (next != rotation) { rotation = next; camera?.rotate(next) }
            }
        }
    }

    private fun openCamera() {
        lifecycleScope.launch {
            try {
                val source = camera ?: CameraSource(this@MainActivity, findViewById(R.id.preview), ProcessCameraProvider.awaitInstance(this@MainActivity)).also { camera = it }
                store.choices = store.choices.copy(cameraId = source.open(store.choices, rotation))
                problem = null
                fillChoices(source)
                route()
            } catch (e: Exception) { problem = "The camera could not be opened. ${e.message ?: ""}".take(300); message.text = problem; if (running) say(problem) }
            link?.send(info())
        }
    }
    private fun askInSettings() {
        needsSettings = true
        message.text = "Studio Camera needs the camera. Allow it in this app's settings."
        connect.text = "Open settings"
        connect.isEnabled = true
    }
    /** Coming back from the settings with the camera allowed. */
    override fun onResume() {
        super.onResume()
        if (needsSettings && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { needsSettings = false; showIdle(null); openCamera() }
    }
    private fun route() {
        camera?.onFrame = link?.let { l -> { frame -> l.frame(frame) } }
    }

    private fun choose(change: (Choices) -> Choices) {
        val next = change(store.choices)
        if (next == store.choices) return
        store.choices = next
        openCamera()
    }
    private fun flip() {
        val lenses = camera?.lenses ?: return
        val facing = lenses.firstOrNull { it.id == store.choices.cameraId }?.facing
        lenses.firstOrNull { it.facing == if (facing == "front") "back" else "front" }?.let { lens -> choose { it.copy(cameraId = lens.id) } }
    }
    private fun fillChoices(source: CameraSource) {
        filling = true
        val now = store.choices
        fill(R.id.camera, source.lenses.map { it.label }, source.lenses.indexOfFirst { it.id == now.cameraId }) { i -> choose { it.copy(cameraId = source.lenses[i].id) } }
        fill(R.id.size, SIZES.map { it.first }, SIZES.indexOfFirst { it.second == now.width }) { i -> choose { it.copy(width = SIZES[i].second, height = SIZES[i].third) } }
        fill(R.id.rate, RATES.map { "$it" }, RATES.indexOf(now.frameRate)) { i -> choose { it.copy(frameRate = RATES[i]) } }
        filling = false
    }
    private fun fill(id: Int, items: List<String>, selected: Int, chosen: (Int) -> Unit) {
        val spinner = findViewById<Spinner>(id)
        spinner.onItemSelectedListener = null
        spinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, items)
        if (selected >= 0) spinner.setSelection(selected, false)
        spinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, itemId: Long) { if (!filling && position != selected) chosen(position) }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
    }

    private fun scanCode(on: Boolean) {
        scanning = on
        connect.visibility = if (on) View.GONE else View.VISIBLE
        if (on) { stop("Point the camera at the code on the computer."); }
        else if (!running) showIdle(null)
        scan.text = if (on) getString(R.string.cancel) else scanLabel()
        camera?.onCode = if (!on) null else { text -> Invitation.parse(text)?.let { found -> runOnUiThread { if (scanning) { scanCode(false); invite(found) } } } }
    }
    private fun invite(found: Invitation) { invitation = found; start() }

    private fun start() {
        if (invitation == null && store.pairing == null) { showIdle("Scan the code shown on the computer to pair this phone."); return }
        running = true
        attempt = 0
        setup.visibility = View.GONE
        controls.visibility = View.VISIBLE
        begin(0)
    }
    private fun stop(text: String) {
        running = false
        session?.cancel()
        link?.close()
        link = null
        route()
        updateMicrophone()
        showIdle(text)
    }
    private fun showIdle(text: String?) {
        showStatus("Not connected", IDLE)
        say(null)
        clock.stop()
        clock.visibility = View.GONE
        controls.visibility = View.GONE
        showSheet(false)
        setup.visibility = View.VISIBLE
        connect.text = getString(R.string.connect)
        connect.isEnabled = store.pairing != null || invitation != null
        scan.text = scanLabel()
        message.text = text ?: store.pairing?.let { "Paired with ${it.computer}." } ?: "On the computer, open Cameras, turn on phone cameras and choose Pair a phone. Then tap Scan code here."
    }

    private fun scanLabel(): String = getString(if (store.pairing == null) R.string.scan else R.string.scan_new)

    private fun begin(wait: Long) {
        session?.cancel()
        link?.close()
        link = null
        route()
        session = lifecycleScope.launch {
            delay(wait)
            showStatus(if (attempt == 0) "Connecting" else "Reconnecting", WAITING)
            try {
                val made = open()
                link = made
                attempt = 0
                route()
                made.keyFrame()
                made.send(info())
                showStatus("Live to ${store.pairing?.computer ?: "the computer"}", LIVE)
                say(null)
                if (clock.visibility != View.VISIBLE) { clock.base = SystemClock.elapsedRealtime(); clock.visibility = View.VISIBLE; clock.start() }
                if (microphone == null && sound != "blocked") updateMicrophone()
            } catch (e: Refused) {
                store.pairing = null
                stop(e.message ?: "The computer refused this phone.")
            } catch (e: IOException) { retry(e.message ?: "The computer cannot be reached.") }
        }
    }
    private fun retry(why: String) {
        if (!running) return
        val wait = WAITS[attempt.coerceAtMost(WAITS.size - 1)]
        attempt += 1
        showStatus("Trying again", WAITING)
        say(why)
        begin(wait)
    }

    /** Uses the pairing the phone has. If the computer no longer knows it, a waiting code makes a new one. */
    private suspend fun open(): Link {
        val invited = invitation
        val known = store.pairing
        if (invited == null) return connect(known ?: throw Refused("Scan the code shown on the computer to pair this phone."))
        val sameComputer = known != null && (invited.cable || known.fingerprint == invited.fingerprint)
        if (sameComputer) {
            try {
                val moved = known!!.copy(host = invited.host, port = invited.port, fingerprint = invited.fingerprint)
                return connect(moved).also { store.pairing = moved; invitation = null }
            } catch (_: Refused) { /* pair again below */ }
        }
        val token = invited.token ?: throw Refused("This code is not complete. Show a new one on the computer.")
        val reply = Api(invited.host, invited.port, invited.fingerprint).post("/api/pair", JSONObject().put("token", token).put("name", phoneName()).put("platform", "android"))
        val pairing = Pairing(reply.getString("computer"), reply.getInt("phoneId"), reply.getString("secret"), invited.host, invited.port, invited.fingerprint)
        store.pairing = pairing
        invitation = null
        return connect(pairing)
    }
    private suspend fun connect(pairing: Pairing): Link {
        val api = Api(pairing.host, pairing.port, pairing.fingerprint)
        val events = object : LinkEvents {
            override fun onMessage(message: JSONObject) = runOnUiThread { handle(message) }
            override fun onDown(refused: String?) = runOnUiThread { if (refused != null) { store.pairing = null; stop(refused) } else if (running) retry("The connection was lost.") }
        }
        return if (pairing.cable) CableLink.connect(api, pairing, store.choices.frameRate, events) else WirelessLink.connect(api, pairing, ::info, events)
    }

    private fun handle(message: JSONObject) {
        when (message.optString("type")) {
            "ping" -> link?.send(JSONObject().put("type", "pong").put("t", message.getDouble("t")).put("clock", System.currentTimeMillis()))
            "configure" -> choose { now -> now.copy(
                cameraId = message.optString("cameraId").ifEmpty { now.cameraId }, width = message.optInt("width", now.width), height = message.optInt("height", now.height), frameRate = message.optInt("frameRate", now.frameRate),
            ) }
            "forgotten" -> { store.pairing = null; stop("This phone was removed on the computer. Scan a new code to use it again.") }
        }
    }

    private fun phoneName(): String = (Settings.Global.getString(contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() } ?: Build.MODEL).take(80)
    private fun info(): JSONObject {
        val source = camera
        return JSONObject().put("type", "info").put("name", phoneName()).put("platform", "android").put("app", "native")
            .put("cameras", JSONArray(source?.lenses.orEmpty().take(20).map { JSONObject().put("id", it.id).put("label", it.label).put("facing", it.facing) }))
            .put("cameraId", store.choices.cameraId ?: JSONObject.NULL).put("width", source?.width ?: 0).put("height", source?.height ?: 0).put("frameRate", source?.measuredRate ?: 0)
            .put("encodeMs", link?.encodeMs ?: JSONObject.NULL)
            .put("captureMs", source?.delayMs ?: 0.0).put("soundMs", microphone?.delayMs ?: 0.0).put("sound", sound).put("problem", problem ?: JSONObject.NULL)
    }
    private fun report() {
        val now = link
        now?.send(info())
        val facts = linkedMapOf("Computer" to (store.pairing?.let { "${it.computer} (${it.host}:${it.port})" } ?: "-"), "Route" to (now?.kind ?: "-"))
        facts.putAll(now?.describe().orEmpty())
        camera?.let { facts["Camera"] = "${it.width} x ${it.height}, ${it.measuredRate}/s" }
        facts["Microphone"] = when (sound) { "on" -> "On, $SOUND_RATE Hz"; "off" -> "Off"; else -> "Not available" }
        details.text = facts.entries.joinToString("\n") { "${it.key}: ${it.value}" }
    }
}
