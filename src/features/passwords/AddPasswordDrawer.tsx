import { useId, useState, type ChangeEvent } from "react"
import { PasswordStrength } from "./PasswordStrength";
import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerFooter,
  DrawerClose,
  DrawerTrigger,
} from "@/components/ui/drawer"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Plus, Eye, EyeOff, Save, X } from "lucide-react"
import { toast } from "sonner"
import { useAuthUser } from "@/hooks/useAuth"
import { addPassword, type PasswordInput } from "@/services/passwords.service"

const EMPTY_FORM: PasswordInput = { website: "", username: "", password: "", notes: "" }

export default function AddPasswordDrawer() {
  const loggedInUser = useAuthUser()
  const [open, setOpen] = useState<boolean>(false)
  const [form, setForm] = useState<PasswordInput>(EMPTY_FORM)
  const [showPassword, setShowPassword] = useState<boolean>(false)
  const [saving, setSaving] = useState(false)
  // Unique ids: the details card on the same page has fields with the same labels.
  const id = useId()
  const ids = { website: `${id}-website`, username: `${id}-username`, password: `${id}-password`, notes: `${id}-notes` }

  const isValid = Boolean(form.website && form.username && form.password)

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  const handleSubmit = async (): Promise<void> => {
    if (!loggedInUser) {
      toast.error("You must be logged in to save a password.")
      return
    }

    setSaving(true)
    try {
      await addPassword(loggedInUser.uid, form)
      toast.success("Password saved successfully!")
      resetForm()
      setOpen(false)
    } catch (error) {
      console.error(error)
      toast.error("Failed to save password. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  const resetForm = (): void => {
    setForm(EMPTY_FORM)
    setShowPassword(false)
  }

  const handleCancel = (): void => {
    resetForm()
    setOpen(false)
  }

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>
        <Button className="sheen cursor-pointer">
          <Plus />
          <span className="sr-only sm:not-sr-only">Save Password</span>
        </Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="text-left">
          <p className="kicker">New entry</p>
          <DrawerTitle>Save Your Password</DrawerTitle>
          <DrawerDescription>
            Store your login details securely.
          </DrawerDescription>
        </DrawerHeader>

        <div className="grid gap-4 overflow-y-auto px-4 pb-2">
          <div className="grid gap-2">
            <Label htmlFor={ids.website}>Website Address</Label>
            <Input
              id={ids.website}
              name="website"
              value={form.website}
              onChange={handleChange}
              placeholder="Enter the website address..."
              required
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor={ids.username}>Username / Email / Phone number</Label>
            <Input
              id={ids.username}
              name="username"
              value={form.username}
              onChange={handleChange}
              placeholder="Enter the username / email / phone number..."
              required
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor={ids.password}>Password</Label>
            <div className="relative">
              <Input
                id={ids.password}
                name="password"
                type={showPassword ? "text" : "password"}
                value={form.password}
                onChange={handleChange}
                placeholder="Enter the password..."
                required
                className="pr-12"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1/2 h-9 w-9 -translate-y-1/2 p-0"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
            <PasswordStrength value={form.password} />
          </div>

          <div className="grid gap-2">
            <Label htmlFor={ids.notes}>Notes (Optional)</Label>
            <Textarea
              id={ids.notes}
              name="notes"
              value={form.notes}
              onChange={handleChange}
              placeholder="Max 300 characters..."
              maxLength={300}
            />
          </div>
        </div>

        <DrawerFooter className="flex-row gap-2">
          <DrawerClose asChild>
            <Button className="flex-1 cursor-pointer" variant="ghost" onClick={handleCancel}>
              <X />
              Cancel
            </Button>
          </DrawerClose>
          <Button className="flex-[2] cursor-pointer" onClick={handleSubmit} disabled={!isValid || saving}>
            <Save />
            Save
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}
